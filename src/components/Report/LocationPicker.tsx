
import { useEffect, useMemo, useRef, useState } from "react";
import {
  CircleMarker,
  MapContainer,
  Marker,
  Polygon,
  TileLayer,
  useMap,
  useMapEvents,
} from "react-leaflet";
import L from "leaflet";
import { FiNavigation } from "react-icons/fi";
import "leaflet/dist/leaflet.css";

const TANKULAN_CENTER: [number, number] = [
  8.361106,
  124.8647778,
];

const TANKULAN_RING: [number, number][] = [
  [124.88064795100003, 8.376501515000033],
  [124.86265280700002, 8.38962218000006],
  [124.85238373400011, 8.34732902700006],
  [124.8780665600001, 8.344343266000067],
  [124.88129733000007, 8.356884057000059],
  [124.88064795100003, 8.376501515000033],
];

function isPointOnSegment(
  longitude: number,
  latitude: number,
  start: [number, number],
  end: [number, number]
) {
  const epsilon = 1e-10;

  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const px = longitude - start[0];
  const py = latitude - start[1];

  const cross = px * dy - py * dx;

  if (Math.abs(cross) > epsilon) {
    return false;
  }

  const dot = px * dx + py * dy;
  const lengthSquared = dx * dx + dy * dy;

  return (
    dot >= -epsilon &&
    dot <= lengthSquared + epsilon
  );
}

export function isWithinTankulan(
  latitude: number,
  longitude: number
) {
  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180
  ) {
    return false;
  }

  let inside = false;

  for (
    let i = 0, j = TANKULAN_RING.length - 1;
    i < TANKULAN_RING.length;
    j = i++
  ) {
    const current = TANKULAN_RING[i];
    const previous = TANKULAN_RING[j];

    if (
      isPointOnSegment(
        longitude,
        latitude,
        previous,
        current
      )
    ) {
      return true;
    }

    const intersects =
      (current[1] > latitude) !==
        (previous[1] > latitude) &&
      longitude <
        ((previous[0] - current[0]) *
          (latitude - current[1])) /
          (previous[1] - current[1]) +
          current[0];

    if (intersects) {
      inside = !inside;
    }
  }

  return inside;
}

const TANKULAN_BOUNDARY: [number, number][] =
  TANKULAN_RING.map(
    ([longitude, latitude]) => [
      latitude,
      longitude,
    ]
  );

const TANKULAN_AREAS = [
  "CENTRO",
  "TUMAMPONG",
  "ST. JOSEPH",
  "MULBERRY",
  "MANGIMA",
  "LOWER KALANAWAN",
  "UPPER KALANAWAN",
  "PROPER KALANAWAN",
  "UPPER POL-OTON",
  "LOWER POL-OTON",
  "KIHARE",
  "LOWER SOSOHON",
  "UPPER SOSOHON",
] as const;

const reportPinIcon = L.divIcon({
  className: "cer-ms-report-pin",
  html: `
    <div style="position:relative;width:32px;height:38px;">
      <div style="position:absolute;left:1px;top:0;width:30px;height:30px;background:#dc2626;border:3px solid #fff;border-radius:50% 50% 50% 0;transform:rotate(-45deg);box-shadow:0 4px 12px rgba(0,0,0,.3);display:flex;align-items:center;justify-content:center;">
        <div style="width:9px;height:9px;background:#fff;border-radius:50%;"></div>
      </div>
    </div>
  `,
  iconSize: [32, 38],
  iconAnchor: [16, 36],
  popupAnchor: [0, -36],
});

export interface LocationPickerProps {
  selectedLat?: number;
  selectedLng?: number;
  onLocationChange?: (
    lat: number,
    lng: number,
    addressName?: string,
    communityArea?: string
  ) => void;
  onLocationSelect?: (
    coords: { lat: number; lng: number },
    addressStr?: string
  ) => void;
  onSelectLocation?: (
    coords: { lat: number; lng: number },
    addressStr?: string
  ) => void;
}

function normalizeText(value: string) {
  return value
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim();
}

function findCommunityArea(text: string) {
  const normalized = normalizeText(text);

  return (
    TANKULAN_AREAS.find((area) =>
      normalized.includes(normalizeText(area))
    ) || ""
  );
}

function MapClickHandler({
  onSelect,
}: {
  onSelect: (lat: number, lng: number) => void;
}) {
  useMapEvents({
    click(event) {
      onSelect(
        event.latlng.lat,
        event.latlng.lng
      );
    },
  });

  return null;
}

function RecenterOnChange({
  lat,
  lng,
}: {
  lat: number;
  lng: number;
}) {
  const map = useMap();

  useEffect(() => {
    map.flyTo([lat, lng], map.getZoom(), {
      duration: 0.5,
    });
  }, [lat, lng, map]);

  return null;
}

export default function LocationPicker({
  selectedLat,
  selectedLng,
  onLocationChange,
  onLocationSelect,
  onSelectLocation,
}: LocationPickerProps) {
  const initialLat =
    typeof selectedLat === "number"
      ? selectedLat
      : TANKULAN_CENTER[0];

  const initialLng =
    typeof selectedLng === "number"
      ? selectedLng
      : TANKULAN_CENTER[1];

  const [lat, setLat] = useState(initialLat);
  const [lng, setLng] = useState(initialLng);

  const [currentLocation, setCurrentLocation] =
    useState<{
      lat: number;
      lng: number;
    } | null>(null);

  const [reportAddress, setReportAddress] =
    useState("Barangay Tankulan, Manolo Fortich, Bukidnon");

  const [hasCoordinates, setHasCoordinates] =
    useState(
      typeof selectedLat === "number" &&
        typeof selectedLng === "number"
    );

  const [communityArea, setCommunityArea] =
    useState("");

  const [fetchingAddress, setFetchingAddress] =
    useState(false);

  const [locating, setLocating] =
    useState(false);

  const [locationError, setLocationError] =
    useState("");

  const [tileType, setTileType] =
    useState<"street" | "satellite">("street");

  const markerRef = useRef<L.Marker>(null);
  const locationRequestRef = useRef(0);

  const notifyParent = (
    targetLat: number,
    targetLng: number,
    address: string,
    area: string
  ) => {
    onLocationChange?.(
      targetLat,
      targetLng,
      address,
      area
    );

    onLocationSelect?.(
      {
        lat: targetLat,
        lng: targetLng,
      },
      address
    );

    onSelectLocation?.(
      {
        lat: targetLat,
        lng: targetLng,
      },
      address
    );
  };

  const reverseGeocode = async (
    targetLat: number,
    targetLng: number,
    requestId: number
  ) => {
    if (
      requestId !== locationRequestRef.current
    ) {
      return;
    }

    setFetchingAddress(true);

    try {
      const response = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${targetLat}&lon=${targetLng}&zoom=18&addressdetails=1`,
        {
          headers: {
            Accept: "application/json",
          },
        }
      );

      if (!response.ok) {
        throw new Error("Address lookup failed.");
      }

      const data = await response.json();

      if (
        requestId !== locationRequestRef.current
      ) {
        return;
      }

      const address = data?.address || {};

      const addressParts = Object.values(address)
        .filter(Boolean)
        .join(", ");

      const sourceText =
        `${data?.display_name || ""} ${addressParts}`;

      const detectedArea =
        findCommunityArea(sourceText);

      const displayAddress =
        data?.display_name ||
        "Barangay Tankulan, Manolo Fortich, Bukidnon";

      setReportAddress(displayAddress);
      setCommunityArea(detectedArea);

      notifyParent(
        targetLat,
        targetLng,
        displayAddress,
        detectedArea
      );
    } catch {
      if (
        requestId !== locationRequestRef.current
      ) {
        return;
      }

      const fallbackAddress =
        "Barangay Tankulan, Manolo Fortich, Bukidnon";

      setReportAddress(fallbackAddress);
      setCommunityArea("");

      notifyParent(
        targetLat,
        targetLng,
        fallbackAddress,
        ""
      );
    } finally {
      if (
        requestId === locationRequestRef.current
      ) {
        setFetchingAddress(false);
      }
    }
  };

  const updateReportLocation = (
    targetLat: number,
    targetLng: number
  ) => {
    const requestId =
      ++locationRequestRef.current;

    setLat(targetLat);
    setLng(targetLng);
    setHasCoordinates(true);
    setLocationError("");

    if (
      !isWithinTankulan(
        targetLat,
        targetLng
      )
    ) {
      setFetchingAddress(false);
      setCommunityArea("");
      setReportAddress("Outside Barangay Tankulan");

      setLocationError(
        "This location is outside Barangay Tankulan. Please move the pin inside the barangay boundary to continue."
      );

      notifyParent(
        targetLat,
        targetLng,
        "Outside Barangay Tankulan",
        ""
      );

      return;
    }

    setReportAddress("Identifying location...");
    setCommunityArea("");

    notifyParent(
      targetLat,
      targetLng,
      "Identifying location...",
      ""
    );

    reverseGeocode(
      targetLat,
      targetLng,
      requestId
    );
  };

  useEffect(() => {
    let cancelled = false;

    async function initializeLocation() {
      if (
        typeof selectedLat === "number" &&
        typeof selectedLng === "number"
      ) {
        setLat(selectedLat);
        setLng(selectedLng);
        setHasCoordinates(true);

        updateReportLocation(
          selectedLat,
          selectedLng
        );
      }

      if (!navigator.geolocation) {
        return;
      }

      setLocating(true);

      navigator.geolocation.getCurrentPosition(
        (position) => {
          if (cancelled) return;

          const currentLat =
            position.coords.latitude;

          const currentLng =
            position.coords.longitude;

          setCurrentLocation({
            lat: currentLat,
            lng: currentLng,
          });

          if (
            typeof selectedLat !== "number" ||
            typeof selectedLng !== "number"
          ) {
            updateReportLocation(
              currentLat,
              currentLng
            );
          }

          setLocating(false);
        },
        () => {
          if (!cancelled) {
            setLocating(false);
          }
        },
        {
          enableHighAccuracy: true,
          timeout: 15000,
          maximumAge: 0,
        }
      );
    }

    initializeLocation();

    return () => {
      cancelled = true;
      locationRequestRef.current += 1;
    };
  }, []);

  const handleUseMyLocation = () => {
    if (!navigator.geolocation) {
      setLocationError(
        "Geolocation is not supported by this browser."
      );
      return;
    }

    setLocating(true);
    setLocationError("");

    navigator.geolocation.getCurrentPosition(
      (position) => {
        const currentLat =
          position.coords.latitude;

        const currentLng =
          position.coords.longitude;

        setCurrentLocation({
          lat: currentLat,
          lng: currentLng,
        });

        updateReportLocation(
          currentLat,
          currentLng
        );

        setLocating(false);
      },
      () => {
        setLocationError(
          "Couldn't get your current location. Please allow location access and try again."
        );
        setLocating(false);
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 0,
      }
    );
  };

  const eventHandlers = useMemo(
    () => ({
      dragend() {
        const marker = markerRef.current;

        if (!marker) return;

        const position = marker.getLatLng();

        updateReportLocation(
          position.lat,
          position.lng
        );
      },
    }),
    []
  );

  const isInsideBoundary =
    hasCoordinates &&
    isWithinTankulan(lat, lng);

  return (
    <div className="space-y-3">
      <div className="relative h-80 w-full overflow-hidden rounded-2xl border border-slate-300 shadow-inner">
        <div className="absolute left-2 top-2 z-[1000] flex gap-2">
          <button
            type="button"
            onClick={handleUseMyLocation}
            disabled={locating}
            className="rounded-lg bg-white/95 px-3 py-2 text-[11px] font-bold text-emerald-800 shadow-md border border-slate-200 hover:bg-emerald-50 disabled:opacity-60"
          >
            <span className="inline-flex items-center gap-1.5">
              <FiNavigation size={12} />
              {locating
                ? "Locating..."
                : "My Location"}
            </span>
          </button>
        </div>

        <div className="absolute right-2 top-2 z-[1000] flex rounded-lg bg-white/95 p-0.5 shadow-md border border-slate-200 text-[11px] font-bold">
          <button
            type="button"
            onClick={() =>
              setTileType("street")
            }
            className={`rounded-md px-3 py-1.5 transition-all ${
              tileType === "street"
                ? "bg-emerald-700 text-white"
                : "text-slate-700 hover:bg-slate-100"
            }`}
          >
            Map
          </button>

          <button
            type="button"
            onClick={() =>
              setTileType("satellite")
            }
            className={`rounded-md px-3 py-1.5 transition-all ${
              tileType === "satellite"
                ? "bg-emerald-700 text-white"
                : "text-slate-700 hover:bg-slate-100"
            }`}
          >
            Satellite
          </button>
        </div>

        <MapContainer
          center={[lat, lng]}
          zoom={17}
          minZoom={12}
          maxZoom={20}
          scrollWheelZoom={true}
          style={{
            height: "100%",
            width: "100%",
          }}
        >
          {tileType === "street" ? (
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            />
          ) : (
            <TileLayer
              attribution="Tiles &copy; Esri"
              url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
            />
          )}

          <Polygon
            positions={TANKULAN_BOUNDARY}
            pathOptions={{
              color: "#047857",
              weight: 3,
              fillColor: "#10b981",
              fillOpacity: 0.12,
              dashArray: "7 5",
            }}
          />

          <MapClickHandler
            onSelect={updateReportLocation}
          />

          <RecenterOnChange
            lat={lat}
            lng={lng}
          />

          {currentLocation && (
            <CircleMarker
              center={[
                currentLocation.lat,
                currentLocation.lng,
              ]}
              radius={7}
              pathOptions={{
                color: "#ffffff",
                fillColor: "#2563eb",
                fillOpacity: 0.95,
                weight: 3,
              }}
            />
          )}

          <Marker
            draggable={true}
            eventHandlers={eventHandlers}
            position={[lat, lng]}
            icon={reportPinIcon}
            ref={markerRef}
          />
        </MapContainer>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex items-center gap-4 text-[10px] font-bold text-slate-600">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-full bg-blue-600 border-2 border-white shadow" />
            Your current location
          </span>

          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-full bg-red-600 border-2 border-white shadow" />
            Waste report location
          </span>
        </div>

        <div
          className={`rounded-xl border p-3 text-xs font-bold ${
            hasCoordinates && !isInsideBoundary
              ? "border-rose-200 bg-rose-50 text-rose-700"
              : "border-emerald-200 bg-emerald-50 text-emerald-800"
          }`}
        >
          {hasCoordinates && !isInsideBoundary
            ? "Outside Barangay Tankulan — reporting is not allowed at this location. Drag the pin or tap the map inside the boundary."
            : hasCoordinates
              ? "Inside Barangay Tankulan — this location can be used for your report."
              : "Please select a report location inside Barangay Tankulan."}
        </div>

        <div>
          <p className="text-[9px] font-black uppercase tracking-wider text-slate-400">
            Report Address
          </p>

          <p className="mt-1 text-xs font-extrabold leading-5 text-slate-900">
            {fetchingAddress
              ? "Identifying location..."
              : reportAddress}
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
            <p className="text-[9px] font-black uppercase tracking-wider text-slate-400">
              Community Area
            </p>

            <p className="mt-1 text-xs font-black text-emerald-800">
              {communityArea ||
                "Not automatically identified"}
            </p>
          </div>

          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
            <p className="text-[9px] font-black uppercase tracking-wider text-slate-400">
              Coordinates
            </p>

            <p className="mt-1 font-mono text-[10px] font-black text-slate-800">
              {lat.toFixed(6)}, {lng.toFixed(6)}
            </p>
          </div>
        </div>
      </div>

      {locationError && (
        <p className="text-xs font-semibold text-rose-600">
          {locationError}
        </p>
      )}
    </div>
  );
}
