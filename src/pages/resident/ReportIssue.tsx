
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import * as tf from "@tensorflow/tfjs";
import {
  FiArrowLeft,
  FiCamera,
  FiX,
} from "react-icons/fi";
import { supabase } from "../../lib/supabase";
import LocationPicker, { isWithinTankulan } from "../../components/Report/LocationPicker";

const ISSUE_TYPES = [
  "Select issue type",
  "Illegal Dumping",
  "Uncollected Garbage",
  "Littering",
  "Overflowing Trash Bin",
  "Clogged drainage cause by waste",
  "Others( please specify in description )",
];

type SeverityLevel =
  | "Low"
  | "Moderate"
  | "High";

interface SeverityResult {
  level: SeverityLevel;
  explanation: string;
}

interface SeverityAnalysis {
  severity: SeverityResult;
  confidence: number | null;
  source: "TensorFlow model" | "TensorFlow visual estimate";
}

const MODEL_URL =
  "/models/waste-severity/model.json";

const DEFAULT_MODEL_LABELS: SeverityLevel[] = [
  "Low",
  "Moderate",
  "High",
];

let modelPromise: Promise<tf.LayersModel | null> | null = null;
let labelsPromise: Promise<SeverityLevel[]> | null = null;

function getSeverityClass(
  level: SeverityLevel
) {
  switch (level) {
    case "High":
      return "bg-orange-50 border-orange-200 text-orange-800";

    case "Moderate":
      return "bg-amber-50 border-amber-200 text-amber-800";

    case "Low":
      return "bg-emerald-50 border-emerald-200 text-emerald-800";

    default:
      return "bg-slate-50 border-slate-200 text-slate-800";
  }
}

function getSeverityExplanation(
  level: SeverityLevel
) {
  switch (level) {
    case "High":
      return "The image shows a high visual waste-accumulation pattern that should receive priority barangay assessment.";

    case "Moderate":
      return "The image shows a moderate visual waste-accumulation pattern that requires barangay monitoring and action.";

    case "Low":
      return "The image shows a lower visual waste-accumulation pattern that can generally be handled through routine monitoring or cleanup.";
  }
}

function severityRank(
  level: SeverityLevel
) {
  if (level === "High") return 3;
  if (level === "Moderate") return 2;
  return 1;
}

function normalizeLabels(
  values: unknown
): SeverityLevel[] {
  if (!Array.isArray(values)) {
    return DEFAULT_MODEL_LABELS;
  }

  const normalized = values
    .map((value) =>
      String(value).trim().toLowerCase()
    )
    .map((value) => {
      if (value === "low") return "Low";
      if (value === "moderate") return "Moderate";
      if (value === "high") return "High";
      return null;
    })
    .filter(
      (value): value is SeverityLevel =>
        value !== null
    );

  return normalized.length === 3
    ? normalized
    : DEFAULT_MODEL_LABELS;
}

async function loadSeverityModel() {
  if (!modelPromise) {
    modelPromise = tf
      .loadLayersModel(MODEL_URL)
      .catch(() => null);
  }

  return modelPromise;
}

async function loadSeverityLabels() {
  if (!labelsPromise) {
    labelsPromise = fetch(
      "/models/waste-severity/labels.json"
    )
      .then(async (response) => {
        if (!response.ok) {
          return DEFAULT_MODEL_LABELS;
        }

        const data = await response.json();
        return normalizeLabels(data);
      })
      .catch(() => DEFAULT_MODEL_LABELS);
  }

  return labelsPromise;
}

function loadImageElement(
  file: File
) {
  return new Promise<HTMLImageElement>(
    (resolve, reject) => {
      const objectUrl =
        URL.createObjectURL(file);
      const image = new Image();

      image.onload = () => {
        URL.revokeObjectURL(objectUrl);
        resolve(image);
      };

      image.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        reject(
          new Error(
            "Unable to read the selected image."
          )
        );
      };

      image.src = objectUrl;
    }
  );
}

function preprocessImage(
  image: HTMLImageElement,
  inputWidth: number,
  inputHeight: number,
  channels: number
) {
  let tensor = tf.browser
    .fromPixels(image, 3)
    .resizeBilinear([
      inputHeight,
      inputWidth,
    ])
    .toFloat()
    .div(255)
    .expandDims(0);

  if (channels === 1) {
    tensor = tensor.mean(3).expandDims(3);
  }

  return tensor;
}

async function runTensorFlowModel(
  file: File
): Promise<{
  level: SeverityLevel;
  confidence: number;
}> {
  const model = await loadSeverityModel();
  const labels = await loadSeverityLabels();

  if (!model) {
    throw new Error(
      "LOCAL_MODEL_NOT_FOUND"
    );
  }

  const image = await loadImageElement(file);

  const inputShape =
    model.inputs[0]?.shape || [];

  const inputHeight =
    typeof inputShape[1] === "number"
      ? inputShape[1]
      : 224;

  const inputWidth =
    typeof inputShape[2] === "number"
      ? inputShape[2]
      : 224;

  const channels =
    typeof inputShape[3] === "number"
      ? inputShape[3]
      : 3;

  const input = preprocessImage(
    image,
    inputWidth,
    inputHeight,
    channels
  );

  const prediction = model.predict(
    input
  );

  const output = Array.isArray(
    prediction
  )
    ? prediction[0]
    : prediction;

  const probabilities = tf
    .softmax(
      output.squeeze()
    )
    .dataSync();

  input.dispose();

  if (Array.isArray(prediction)) {
    prediction.forEach((tensor) =>
      tensor.dispose()
    );
  } else {
    prediction.dispose();
  }

  let bestIndex = 0;
  let bestProbability = probabilities[0] || 0;

  for (
    let index = 1;
    index < probabilities.length;
    index += 1
  ) {
    if (
      probabilities[index] >
      bestProbability
    ) {
      bestIndex = index;
      bestProbability =
        probabilities[index];
    }
  }

  const level =
    labels[bestIndex] || "Moderate";

  return {
    level,
    confidence: bestProbability,
  };
}

async function runVisualFallback(
  file: File
): Promise<{
  level: SeverityLevel;
  score: number;
}> {
  const image = await loadImageElement(file);

  const measurementTensor = tf.tidy(
    (): tf.Tensor1D => {
      const imageTensor = tf.browser
        .fromPixels(image, 3)
        .resizeBilinear([224, 224])
        .toFloat()
        .div(255);

      const gray = imageTensor.mean(2);

      const grayInput = gray
        .expandDims(0)
        .expandDims(3) as tf.Tensor4D;

      const sobelX: tf.Tensor4D = tf.tensor4d(
        [
          -1, 0, 1,
          -2, 0, 2,
          -1, 0, 1,
        ],
        [3, 3, 1, 1]
      );

      const sobelY: tf.Tensor4D = tf.tensor4d(
        [
          -1, -2, -1,
          0, 0, 0,
          1, 2, 1,
        ],
        [3, 3, 1, 1]
      );

      const gradientX = tf.conv2d(
        grayInput,
        sobelX,
        1,
        "same"
      );

      const gradientY = tf.conv2d(
        grayInput,
        sobelY,
        1,
        "same"
      );

      const magnitude = tf.sqrt(
        gradientX.square().add(
          gradientY.square()
        )
      ).squeeze();

      const edgeDensity = Number(
        magnitude
          .greater(0.18)
          .mean()
          .dataSync()[0]
      );

      const mean = gray.mean();

      const variance = Number(
        gray
          .sub(mean)
          .square()
          .mean()
          .dataSync()[0]
      );

      const darkRatio = Number(
        gray
          .less(0.38)
          .mean()
          .dataSync()[0]
      );

      return tf.tensor1d([
        edgeDensity,
        variance,
        darkRatio,
      ]);
    }
  );

  const measurements = measurementTensor.dataSync();

  measurementTensor.dispose();

  const edgeDensity = measurements[0];
  const variance = measurements[1];
  const darkRatio = measurements[2];

  const edgeScore = Math.min(
    1,
    edgeDensity / 0.24
  );

  const contrastScore = Math.min(
    1,
    Math.sqrt(variance) / 0.28
  );

  const darkScore = Math.min(
    1,
    darkRatio / 0.6
  );

  const score = Math.max(
    0,
    Math.min(
      1,
      edgeScore * 0.55 +
        contrastScore * 0.3 +
        darkScore * 0.15
    )
  );

  let level: SeverityLevel =
    "Low";

  if (score >= 0.62) {
    level = "High";
  } else if (score >= 0.36) {
    level = "Moderate";
  }

  return {
    level,
    score,
  };
}

async function analyzeImage(
  file: File
): Promise<SeverityAnalysis> {
  try {
    const modelResult =
      await runTensorFlowModel(file);

    return {
      severity: {
        level: modelResult.level,
        explanation:
          getSeverityExplanation(
            modelResult.level
          ),
      },
      confidence:
        modelResult.confidence,
      source: "TensorFlow model",
    };
  } catch {
    const fallbackResult =
      await runVisualFallback(file);

    return {
      severity: {
        level: fallbackResult.level,
        explanation:
          getSeverityExplanation(
            fallbackResult.level
          ),
      },
      confidence: null,
      source:
        "TensorFlow visual estimate",
    };
  }
}

export default function ReportIssue() {
  const navigate = useNavigate();
  const analysisRun = useRef(0);

  const [issueType, setIssueType] =
    useState<string>(
      "Select issue type"
    );

  const [description, setDescription] =
    useState<string>("");

  const [images, setImages] =
    useState<File[]>([]);

  const [previews, setPreviews] =
    useState<string[]>([]);

  const [locationName, setLocationName] =
    useState<string>("");

  const [communityArea, setCommunityArea] =
    useState<string>("");

  const [coords, setCoords] = useState<{
    lat: number | null;
    lng: number | null;
  }>({
    lat: null,
    lng: null,
  });

  const [analyzingAI, setAnalyzingAI] =
    useState(false);

  const [severity, setSeverity] =
    useState<SeverityAnalysis | null>(null);

  const [submitting, setSubmitting] =
    useState(false);

  const [savingDraft, setSavingDraft] =
    useState(false);

  const [errorMessage, setErrorMessage] =
    useState("");

  useEffect(() => {
    const runId = ++analysisRun.current;

    if (images.length === 0) {
      setSeverity(null);
      setAnalyzingAI(false);
      return;
    }

    async function analyzeImages() {
      setAnalyzingAI(true);
      setErrorMessage("");

      try {
        const results =
          await Promise.all(
            images.map((file) =>
              analyzeImage(file)
            )
          );

        if (
          runId !== analysisRun.current
        ) {
          return;
        }

        const strongest = results.reduce(
          (current, candidate) => {
            if (!current) {
              return candidate;
            }

            return severityRank(
              candidate.severity.level
            ) >
              severityRank(
                current.severity.level
              )
              ? candidate
              : current;
          },
          null as SeverityAnalysis | null
        );

        setSeverity(strongest);
      } catch (error) {
        console.error(
          "TensorFlow image analysis failed:",
          error
        );

        if (
          runId === analysisRun.current
        ) {
          setSeverity(null);
          setErrorMessage(
            "The image could not be analyzed. Please try another photo."
          );
        }
      } finally {
        if (
          runId === analysisRun.current
        ) {
          setAnalyzingAI(false);
        }
      }
    }

    analyzeImages();
  }, [images]);

  const handleImageChange = (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    if (!e.target.files) return;

    const filesArray = Array.from(
      e.target.files
    );

    const remainingSlots =
      5 - images.length;

    if (remainingSlots <= 0) {
      setErrorMessage(
        "You can upload a maximum of 5 photos."
      );
      e.target.value = "";
      return;
    }

    const selectedFiles = filesArray
      .slice(0, remainingSlots)
      .filter((file) =>
        file.type.startsWith("image/")
      );

    if (selectedFiles.length === 0) {
      setErrorMessage(
        "Please select valid image files."
      );
      e.target.value = "";
      return;
    }

    const combinedFiles = [
      ...images,
      ...selectedFiles,
    ];

    setImages(combinedFiles);

    setPreviews((oldPreviews) => {
      oldPreviews.forEach((url) =>
        URL.revokeObjectURL(url)
      );

      return combinedFiles.map((file) =>
        URL.createObjectURL(file)
      );
    });

    setErrorMessage("");
    e.target.value = "";
  };

  const removeImage = (index: number) => {
    const previewToRemove =
      previews[index];

    if (previewToRemove) {
      URL.revokeObjectURL(
        previewToRemove
      );
    }

    setImages((current) =>
      current.filter((_, i) =>
        i !== index
      )
    );

    setPreviews((current) =>
      current.filter((_, i) =>
        i !== index
      )
    );

    setErrorMessage("");
  };

  const handleLocationChange = (
    lat: number,
    lng: number,
    addressName?: string,
    areaName?: string
  ) => {
    setCoords({ lat, lng });

    if (!isWithinTankulan(lat, lng)) {
      setLocationName("Outside Barangay Tankulan");
      setCommunityArea("");
      setErrorMessage(
        "This location is outside Barangay Tankulan. Please select a location inside the barangay boundary."
      );
      return;
    }

    setErrorMessage("");

    if (addressName) {
      setLocationName(addressName);
    }

    setCommunityArea(areaName || "");
  };

  const uploadImages = async (
    userId: string
  ): Promise<string[]> => {
    if (images.length === 0) {
      return [];
    }

    const uploadedUrls: string[] = [];

    for (
      let i = 0;
      i < images.length;
      i += 1
    ) {
      const file = images[i];

      if (!file) continue;

      const fileExt =
        file.name
          .split(".")
          .pop()
          ?.toLowerCase() ||
        "jpg";

      const fileName =
        `${userId}_${Date.now()}_${i}.${fileExt}`;

      const filePath =
        `reports/${fileName}`;

      const { error: uploadError } =
        await supabase.storage
          .from("report-photos")
          .upload(
            filePath,
            file,
            {
              cacheControl: "3600",
              upsert: false,
            }
          );

      if (uploadError) {
        throw new Error(
          `Photo upload failed for ${file.name}: ${uploadError.message}`
        );
      }

      const {
        data: publicUrlData,
      } = supabase.storage
        .from("report-photos")
        .getPublicUrl(filePath);

      if (!publicUrlData?.publicUrl) {
        throw new Error(
          "Photo uploaded successfully, but its public URL could not be created."
        );
      }

      uploadedUrls.push(
        publicUrlData.publicUrl
      );
    }

    if (
      uploadedUrls.length !==
      images.length
    ) {
      throw new Error(
        "Not all selected photos were uploaded successfully."
      );
    }

    return uploadedUrls;
  };

  const validateBeforeSave = () => {
    if (
      coords.lat === null ||
      coords.lng === null
    ) {
      setErrorMessage(
        "Please allow location access or select a report location on the map."
      );
      return false;
    }

    if (!isWithinTankulan(coords.lat, coords.lng)) {
      setErrorMessage(
        "You cannot save or submit a report outside Barangay Tankulan. Please move the map pin inside the barangay boundary."
      );
      return false;
    }

    if (!locationName.trim() || locationName === "Outside Barangay Tankulan") {
      setErrorMessage(
        "Please wait for the map to identify a valid report address inside Barangay Tankulan."
      );
      return false;
    }

    return true;
  };

  const handleSaveDraft = async () => {
    setSavingDraft(true);
    setErrorMessage("");

    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user) {
        setErrorMessage(
          "Please log in to save a draft."
        );
        return;
      }

      if (!validateBeforeSave()) {
        return;
      }

      const imageUrls =
        await uploadImages(user.id);

      const draftSeverity =
        severity?.severity.level ||
        "Moderate";

      const { error } =
        await supabase
          .from("reports")
          .insert([
            {
              user_id: user.id,
              category:
                issueType ===
                "Select issue type"
                  ? "Draft"
                  : issueType,
              title:
                issueType ===
                "Select issue type"
                  ? "Draft Waste Report"
                  : issueType,
              waste_type:
                issueType ===
                "Select issue type"
                  ? "Draft Waste Report"
                  : issueType,
              description:
                description.trim(),
              location_name:
                locationName.trim(),
              latitude: coords.lat,
              longitude: coords.lng,
              image_urls: imageUrls,
              severity: draftSeverity,
              status: "Draft",
            },
          ]);

      if (error) {
        throw new Error(
          `Error saving draft: ${error.message}`
        );
      }

      navigate("/drafts");
    } catch (error) {
      console.error(
        "Failed to save draft:",
        error
      );

      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Failed to save draft."
      );
    } finally {
      setSavingDraft(false);
    }
  };

  const handleSubmit = async (
    e: React.FormEvent<HTMLFormElement>
  ) => {
    e.preventDefault();

    if (
      issueType ===
      "Select issue type"
    ) {
      setErrorMessage(
        "Please select an issue type."
      );
      return;
    }

    if (!description.trim()) {
      setErrorMessage(
        "Please provide a description of the waste concern."
      );
      return;
    }

    if (images.length === 0) {
      setErrorMessage(
        "Please upload at least one photo of the waste concern."
      );
      return;
    }

    if (!validateBeforeSave()) {
      return;
    }

    if (analyzingAI) {
      setErrorMessage(
        "Please wait for the TensorFlow image analysis to finish."
      );
      return;
    }

    if (!severity) {
      setErrorMessage(
        "The waste photo could not be analyzed. Please upload another photo."
      );
      return;
    }

    setSubmitting(true);
    setErrorMessage("");

    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user) {
        throw new Error(
          "Please log in to submit a report."
        );
      }

      const imageUrls =
        await uploadImages(user.id);

      const reportPayload = {
        user_id: user.id,
        category: issueType,
        title: issueType,
        waste_type: issueType,
        description:
          description.trim(),
        location_name:
          locationName.trim(),
        latitude: coords.lat,
        longitude: coords.lng,
        image_urls: imageUrls,
        severity:
          severity.severity.level,
        status: "Pending",
      };

      const {
        data,
        error,
      } = await supabase
        .from("reports")
        .insert([
          reportPayload,
        ])
        .select("id")
        .single();

      if (error) {
        throw new Error(
          `Failed to submit report: ${error.message}`
        );
      }

      if (!data?.id) {
        throw new Error(
          "The report was not returned after submission."
        );
      }

      setIssueType(
        "Select issue type"
      );
      setDescription("");
      setImages([]);

      previews.forEach((url) =>
        URL.revokeObjectURL(url)
      );

      setPreviews([]);
      setSeverity(null);
      setCommunityArea("");

      navigate(
        `/report/${data.id}`
      );
    } catch (error) {
      console.error(
        "Failed to submit waste report:",
        error
      );

      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Failed to submit report."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-xl mx-auto bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 shadow-sm space-y-6 font-sans">
      <div className="flex items-center justify-between border-b border-slate-100 pb-4">
        <button
          type="button"
          onClick={() =>
            navigate(-1)
          }
          className="p-2 hover:bg-slate-100 rounded-xl text-slate-700 transition-all"
        >
          <FiArrowLeft size={20} />
        </button>

        <h1 className="text-lg font-black text-slate-900 tracking-wider uppercase">
          CERMS
        </h1>

        <div className="w-8" />
      </div>

      <div className="text-center space-y-1">
        <h2 className="text-2xl font-black text-slate-900">
          Submit Waste Report
        </h2>

        <p className="text-xs text-slate-500 font-semibold">
          Please provide the details of the issue
        </p>
      </div>

      {errorMessage && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold rounded-xl text-center">
          {errorMessage}
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="space-y-5"
      >
        <div>
          <select
            value={issueType}
            onChange={(event) =>
              setIssueType(
                event.target.value
              )
            }
            required
            className="w-full px-4 py-3 bg-white border border-slate-300 rounded-xl text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
          >
            {ISSUE_TYPES.map(
              (type) => (
                <option
                  key={type}
                  value={type}
                  disabled={
                    type ===
                    "Select issue type"
                  }
                >
                  {type}
                </option>
              )
            )}
          </select>
        </div>

        <div>
          <label className="block text-xs font-extrabold text-slate-900 mb-1.5">
            Description
          </label>

          <textarea
            rows={3}
            value={description}
            onChange={(event) =>
              setDescription(
                event.target.value
              )
            }
            placeholder="Describe the issue..."
            className="w-full p-4 bg-white border border-slate-300 rounded-xl text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
          />
        </div>

        <div>
          <p className="text-center text-xs font-extrabold text-slate-900 mb-2">
            Upload Photo Maximum of 5
          </p>

          <div className="grid grid-cols-2 gap-3">
            <div className="border-2 border-dashed border-slate-300 rounded-2xl p-6 bg-slate-50/50 hover:bg-slate-100/50 transition-all text-center relative">
              <input
                type="file"
                accept="image/*"
                multiple
                onChange={handleImageChange}
                className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
              />

              <div className="space-y-1.5 flex flex-col items-center justify-center">
                <FiCamera
                  size={28}
                  className="text-emerald-700"
                />

                <span className="text-xs font-extrabold text-slate-800 block">
                  Choose File
                </span>

                <span className="text-[11px] text-slate-400 font-semibold block">
                  JPG, PNG up to 1 GB
                </span>
              </div>
            </div>

            <div className="border-2 border-dashed border-slate-300 rounded-2xl p-6 bg-slate-50/50 hover:bg-slate-100/50 transition-all text-center relative">
              <input
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handleImageChange}
                className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
              />

              <div className="space-y-1.5 flex flex-col items-center justify-center">
                <FiCamera
                  size={28}
                  className="text-emerald-700"
                />

                <span className="text-xs font-extrabold text-slate-800 block">
                  Take Photo
                </span>

                <span className="text-[11px] text-slate-400 font-semibold block">
                  Use device camera
                </span>
              </div>
            </div>
          </div>

          {previews.length > 0 && (
            <div className="grid grid-cols-5 gap-2 mt-3">
              {previews.map(
                (src, index) => (
                  <div
                    key={`${src}-${index}`}
                    className="relative h-16 rounded-xl overflow-hidden border border-slate-200 group"
                  >
                    <img
                      src={src}
                      alt={`Upload preview ${index + 1}`}
                      className="w-full h-full object-cover"
                    />

                    <button
                      type="button"
                      onClick={() =>
                        removeImage(index)
                      }
                      className="absolute top-1 right-1 bg-black/70 text-white rounded-full p-1 hover:bg-black transition-all"
                    >
                      <FiX size={10} />
                    </button>
                  </div>
                )
              )}
            </div>
          )}
        </div>

        {severity && (
          <div>
            <label className="block text-xs font-extrabold text-slate-900 mb-1.5 text-center">
              Automated Severity Assessment
            </label>

            <div
              className={`rounded-2xl border p-4 text-center ${getSeverityClass(
                severity.severity.level
              )}`}
            >
              <p className="text-[10px] font-extrabold uppercase tracking-wider opacity-70">
                {analyzingAI
                  ? "TensorFlow Analyzing Image..."
                  : severity.source}
              </p>

              {analyzingAI ? (
                <div className="py-2 text-xs font-bold animate-pulse">
                  Analyzing waste accumulation patterns...
                </div>
              ) : (
                <>
                  <h4 className="text-lg font-black mt-1">
                    {severity.severity.level}
                  </h4>

                  {severity.confidence !== null && (
                    <p className="text-[11px] font-black mt-1 opacity-80">
                      Model confidence: {Math.round(severity.confidence * 100)}%
                    </p>
                  )}

                  {severity.source ===
                    "TensorFlow visual estimate" && (
                    <p className="text-[10px] font-bold mt-2 opacity-80">
                      A trained local model was not found, so CERMS is using a TensorFlow visual estimate. Add the trained model to enable the actual classifier.
                    </p>
                  )}

                  <p className="text-xs font-semibold mt-2 leading-relaxed">
                    {severity.severity.explanation}
                  </p>
                </>
              )}
            </div>
          </div>
        )}

        <div>
          <label className="block text-xs font-extrabold text-slate-900 mb-1.5">
            Report Location
          </label>

          <LocationPicker
            selectedLat={
              coords.lat ?? undefined
            }
            selectedLng={
              coords.lng ?? undefined
            }
            onLocationChange={
              handleLocationChange
            }
          />

          <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p className="text-[9px] font-black uppercase tracking-wider text-slate-400">
              Community Area
            </p>

            <p className="mt-1 text-xs font-black text-emerald-800">
              {communityArea ||
                "Identifying area..."}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4 pt-2">
          <button
            type="button"
            onClick={handleSaveDraft}
            disabled={
              savingDraft ||
              submitting
            }
            className="py-3.5 px-4 bg-white border border-slate-300 hover:bg-slate-100 text-slate-900 font-extrabold text-xs rounded-xl shadow-xs transition-all text-center disabled:opacity-50"
          >
            {savingDraft
              ? "SAVING..."
              : "SAVE AS DRAFT"}
          </button>

          <button
            type="submit"
            disabled={
              submitting ||
              savingDraft ||
              analyzingAI
            }
            className="py-3.5 px-4 bg-black hover:bg-slate-900 text-white font-extrabold text-xs rounded-xl shadow-md transition-all text-center disabled:opacity-50"
          >
            {submitting
              ? "SUBMITTING..."
              : analyzingAI
                ? "ANALYZING..."
                : "SUBMIT REPORT"}
          </button>
        </div>
      </form>
    </div>
  );
}
