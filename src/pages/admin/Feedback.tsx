
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  FiMessageSquare,
  FiRefreshCw,
  FiSearch,
  FiStar,
  FiTrendingUp,
  FiUsers,
} from "react-icons/fi";
import { supabase } from "../../lib/supabase";

interface FeedbackRecord {
  id: string;
  report_id: string;
  user_id: string;
  rating: number;
  comment: string | null;
  created_at: string;
}

interface ReportSummary {
  id: string;
  title: string | null;
  waste_type: string | null;
  user_id: string;
}

interface ProfileSummary {
  id: string;
  full_name: string | null;
  email: string | null;
}

interface FeedbackItem extends FeedbackRecord {
  reportTitle: string;
  userName: string;
  userEmail: string;
}

function formatDate(value: string) {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "Unknown date";
  }

  return date.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

function formatDateTime(value: string) {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "Unknown date";
  }

  return date.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

function getRatingLabel(rating: number) {
  switch (rating) {
    case 1:
      return "Poor";
    case 2:
      return "Fair";
    case 3:
      return "Good";
    case 4:
      return "Very Good";
    case 5:
      return "Excellent";
    default:
      return "Not rated";
  }
}

function getRatingColor(rating: number) {
  switch (rating) {
    case 1:
      return "bg-rose-50 text-rose-700 border-rose-200";
    case 2:
      return "bg-orange-50 text-orange-700 border-orange-200";
    case 3:
      return "bg-amber-50 text-amber-700 border-amber-200";
    case 4:
      return "bg-lime-50 text-lime-700 border-lime-200";
    case 5:
      return "bg-emerald-50 text-emerald-700 border-emerald-200";
    default:
      return "bg-slate-50 text-slate-600 border-slate-200";
  }
}

function RatingStars({ rating }: { rating: number }) {
  return (
    <div className="flex items-center gap-1">
      {Array.from({ length: 5 }, (_, index) => (
        <FiStar
          key={index}
          size={16}
          className={
            index < rating
              ? "fill-amber-400 text-amber-500"
              : "text-slate-300"
          }
        />
      ))}
    </div>
  );
}

export default function Feedback() {
  const [feedback, setFeedback] = useState<FeedbackItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [ratingFilter, setRatingFilter] = useState("all");

  const loadFeedback = useCallback(async (showRefresh = false) => {
    try {
      if (showRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }

      setErrorMessage("");

      const {
        data: feedbackRows,
        error: feedbackError,
      } = await supabase
        .from("report_feedback")
        .select(
          "id, report_id, user_id, rating, comment, created_at"
        )
        .order("created_at", {
          ascending: false,
        });

      if (feedbackError) {
        throw feedbackError;
      }

      const records = (feedbackRows || []) as FeedbackRecord[];

      if (records.length === 0) {
        setFeedback([]);
        return;
      }

      const reportIds = Array.from(
        new Set(records.map((item) => item.report_id))
      );

      const userIds = Array.from(
        new Set(records.map((item) => item.user_id))
      );

      const [
        { data: reportRows, error: reportsError },
        { data: profileRows, error: profilesError },
      ] = await Promise.all([
        supabase
          .from("reports")
          .select("id, title, waste_type, user_id")
          .in("id", reportIds),

        supabase
          .from("profiles")
          .select("id, full_name, email")
          .in("id", userIds),
      ]);

      if (reportsError) {
        throw reportsError;
      }

      if (profilesError) {
        throw profilesError;
      }

      const reportMap = new Map<string, ReportSummary>(
        ((reportRows || []) as ReportSummary[]).map((item) => [
          item.id,
          item,
        ])
      );

      const profileMap = new Map<string, ProfileSummary>(
        ((profileRows || []) as ProfileSummary[]).map((item) => [
          item.id,
          item,
        ])
      );

      const formattedFeedback: FeedbackItem[] = records.map((item) => {
        const report = reportMap.get(item.report_id);
        const profile = profileMap.get(item.user_id);

        return {
          ...item,
          reportTitle:
            report?.waste_type ||
            report?.title ||
            "Waste Concern",
          userName: profile?.full_name || "Unknown User",
          userEmail: profile?.email || "Email not available",
        };
      });

      setFeedback(formattedFeedback);
    } catch (error) {
      console.error("Failed to load feedback:", error);

      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Unable to load feedback records."
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadFeedback();

    const channel = supabase
      .channel("admin-report-feedback")
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "report_feedback",
        },
        () => {
          loadFeedback(true);
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [loadFeedback]);

  const averageRating = useMemo(() => {
    if (feedback.length === 0) {
      return 0;
    }

    const total = feedback.reduce(
      (sum, item) => sum + item.rating,
      0
    );

    return total / feedback.length;
  }, [feedback]);

  const ratingCounts = useMemo(() => {
    return [1, 2, 3, 4, 5].map((rating) => ({
      rating,
      count: feedback.filter(
        (item) => item.rating === rating
      ).length,
    }));
  }, [feedback]);

  const positiveFeedback = useMemo(() => {
    return feedback.filter(
      (item) => item.rating >= 4
    ).length;
  }, [feedback]);

  const filteredFeedback = useMemo(() => {
    const normalizedSearch = searchTerm.trim().toLowerCase();

    return feedback.filter((item) => {
      const matchesRating =
        ratingFilter === "all" ||
        item.rating === Number(ratingFilter);

      const searchableText = [
        item.userName,
        item.userEmail,
        item.reportTitle,
        item.comment || "",
        item.report_id,
      ]
        .join(" ")
        .toLowerCase();

      const matchesSearch =
        !normalizedSearch ||
        searchableText.includes(normalizedSearch);

      return matchesRating && matchesSearch;
    });
  }, [feedback, searchTerm, ratingFilter]);

  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="flex items-center gap-3 text-sm font-bold text-slate-500">
          <FiRefreshCw className="animate-spin" />
          Loading feedback...
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen space-y-6 bg-slate-50 p-4 sm:p-6 lg:p-8">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <p className="text-xs font-black uppercase tracking-widest text-emerald-700">
            Community Response
          </p>

          <h1 className="mt-1 text-2xl font-black text-slate-900">
            User Feedback
          </h1>

          <p className="mt-2 text-sm text-slate-500">
            Review ratings and comments submitted for resolved waste concerns.
          </p>
        </div>

        <button
          type="button"
          onClick={() => loadFeedback(true)}
          disabled={refreshing}
          className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs font-black text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:opacity-50"
        >
          <FiRefreshCw
            className={refreshing ? "animate-spin" : ""}
          />
          Refresh Feedback
        </button>
      </div>

      {errorMessage && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-semibold text-rose-700">
          {errorMessage}
          <button
            type="button"
            onClick={() => loadFeedback(true)}
            className="ml-2 font-black underline"
          >
            Try again
          </button>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
              <FiMessageSquare size={20} />
            </div>
            <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
              All Submissions
            </span>
          </div>

          <p className="mt-5 text-3xl font-black text-slate-900">
            {feedback.length}
          </p>
          <p className="mt-1 text-xs font-semibold text-slate-500">
            Total feedback received
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
              <FiStar size={20} />
            </div>
            <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
              Average Rating
            </span>
          </div>

          <div className="mt-5 flex items-center gap-2">
            <p className="text-3xl font-black text-slate-900">
              {averageRating.toFixed(1)}
            </p>
            <span className="text-xs font-bold text-slate-400">
              / 5.0
            </span>
          </div>

          <div className="mt-2">
            <RatingStars rating={Math.round(averageRating)} />
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
              <FiTrendingUp size={20} />
            </div>
            <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
              Positive Ratings
            </span>
          </div>

          <p className="mt-5 text-3xl font-black text-slate-900">
            {feedback.length > 0
              ? `${Math.round(
                  (positiveFeedback / feedback.length) * 100
                )}%`
              : "0%"}
          </p>
          <p className="mt-1 text-xs font-semibold text-slate-500">
            Ratings of 4 or 5 stars
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-violet-50 text-violet-700">
              <FiUsers size={20} />
            </div>
            <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
              With Comments
            </span>
          </div>

          <p className="mt-5 text-3xl font-black text-slate-900">
            {
              feedback.filter(
                (item) => Boolean(item.comment?.trim())
              ).length
            }
          </p>
          <p className="mt-1 text-xs font-semibold text-slate-500">
            Written feedback submissions
          </p>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <h2 className="font-black text-slate-900">
              Rating Distribution
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Overview of submitted star ratings
            </p>
          </div>
        </div>

        <div className="mt-5 space-y-4">
          {ratingCounts
            .slice()
            .reverse()
            .map((item) => {
              const percentage =
                feedback.length > 0
                  ? (item.count / feedback.length) * 100
                  : 0;

              return (
                <div
                  key={item.rating}
                  className="flex items-center gap-3"
                >
                  <div className="flex w-16 shrink-0 items-center gap-1 text-xs font-bold text-slate-600">
                    {item.rating}
                    <FiStar className="fill-amber-400 text-amber-500" />
                  </div>

                  <div className="h-3 flex-1 overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full bg-amber-400 transition-all duration-300"
                      style={{
                        width: `${percentage}%`,
                      }}
                    />
                  </div>

                  <p className="w-10 text-right text-xs font-black text-slate-600">
                    {item.count}
                  </p>
                </div>
              );
            })}
        </div>
      </div>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-100 p-5">
          <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
            <div>
              <h2 className="font-black text-slate-900">
                Submitted Feedback
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                Individual user ratings and comments
              </p>
            </div>

            <div className="flex flex-col gap-3 sm:flex-row">
              <div className="relative">
                <FiSearch
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                  size={16}
                />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(event) =>
                    setSearchTerm(event.target.value)
                  }
                  placeholder="Search feedback..."
                  className="w-full rounded-xl border border-slate-200 py-2.5 pl-9 pr-4 text-xs outline-none transition focus:border-emerald-600 sm:w-64"
                />
              </div>

              <select
                value={ratingFilter}
                onChange={(event) =>
                  setRatingFilter(event.target.value)
                }
                className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-bold text-slate-700 outline-none focus:border-emerald-600"
              >
                <option value="all">All Ratings</option>
                <option value="5">5 Stars</option>
                <option value="4">4 Stars</option>
                <option value="3">3 Stars</option>
                <option value="2">2 Stars</option>
                <option value="1">1 Star</option>
              </select>
            </div>
          </div>
        </div>

        {filteredFeedback.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
              <FiMessageSquare size={25} />
            </div>

            <h3 className="mt-4 font-black text-slate-800">
              {feedback.length === 0
                ? "No feedback received yet"
                : "No matching feedback"}
            </h3>

            <p className="mx-auto mt-2 max-w-sm text-xs leading-6 text-slate-500">
              {feedback.length === 0
                ? "User feedback will appear here after someone submits a rating for a resolved report."
                : "Try changing your search or rating filter."}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredFeedback.map((item) => (
              <article
                key={item.id}
                className="p-5 transition hover:bg-slate-50/70 sm:p-6"
              >
                <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-3">
                      <h3 className="font-black text-slate-900">
                        {item.userName}
                      </h3>

                      <span
                        className={`rounded-full border px-2.5 py-1 text-[10px] font-black ${getRatingColor(
                          item.rating
                        )}`}
                      >
                        {getRatingLabel(item.rating)}
                      </span>
                    </div>

                    <p className="mt-1 break-all text-xs text-slate-400">
                      {item.userEmail}
                    </p>

                    <div className="mt-4 flex flex-wrap items-center gap-3">
                      <RatingStars rating={item.rating} />
                      <span className="text-xs font-black text-slate-700">
                        {item.rating}/5
                      </span>
                    </div>

                    <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50 p-4">
                      <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                        Feedback Comment
                      </p>

                      {item.comment?.trim() ? (
                        <p className="mt-2 whitespace-pre-wrap break-words text-sm font-medium leading-6 text-slate-700">
                          {item.comment}
                        </p>
                      ) : (
                        <p className="mt-2 text-xs italic text-slate-400">
                          No written comment was provided.
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="w-full shrink-0 lg:max-w-[260px]">
                    <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                      Related Waste Concern
                    </p>

                    <p className="mt-2 text-sm font-black text-slate-800">
                      {item.reportTitle}
                    </p>

                    <p className="mt-1 break-all font-mono text-[10px] text-slate-400">
                      Report #{item.report_id.slice(0, 8).toUpperCase()}
                    </p>

                    <div className="mt-4 border-t border-slate-100 pt-3">
                      <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                        Submitted On
                      </p>

                      <p className="mt-1 text-xs font-semibold text-slate-600">
                        {formatDate(item.created_at)}
                      </p>

                      <p className="mt-1 text-[10px] text-slate-400">
                        {formatDateTime(item.created_at)}
                      </p>
                    </div>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}

        <div className="border-t border-slate-100 bg-slate-50 px-5 py-4">
          <p className="text-xs font-semibold text-slate-500">
            Showing {filteredFeedback.length} of {feedback.length} feedback submissions
          </p>
        </div>
      </section>
    </div>
  );
}
