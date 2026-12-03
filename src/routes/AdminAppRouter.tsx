
import { useEffect, useState } from "react";
import {
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
} from "react-router-dom";

import Layout from "../pages/admin/Layout";
import AdminLogin from "../pages/admin/AdminLogin";
import Dashboard from "../pages/admin/Dashboard";
import Reports from "../pages/admin/Reports";
import Map from "../pages/admin/Map";
import ReportDetails from "../pages/admin/ReportDetails";
import CompletionReview from "../pages/admin/CompletionReview";
import Users from "../pages/admin/Users";
import StaffAccounts from "../pages/admin/StaffAccounts";
import Archive from "../pages/admin/Archive";
import Notifications from "../pages/admin/Notifications";
import WasteWeighing from "../pages/admin/WasteWeighing";
import Feedback from "../pages/admin/Feedback";

import { supabase } from "../lib/supabase";

function AdminProtectedRoute() {
  const location = useLocation();
  const [checking, setChecking] = useState(true);
  const [authorized, setAuthorized] = useState(false);

  useEffect(() => {
    let active = true;

    const verifyAdmin = async () => {
      try {
        const {
          data: { session },
          error: sessionError,
        } = await supabase.auth.getSession();

        if (sessionError) {
          throw sessionError;
        }

        if (!session) {
          if (active) {
            setAuthorized(false);
            setChecking(false);
          }

          return;
        }

        const { data: profile, error: profileError } = await supabase
          .from("profiles")
          .select("role")
          .eq("id", session.user.id)
          .maybeSingle();

        if (profileError) {
          throw profileError;
        }

        if (active) {
          setAuthorized(profile?.role === "admin");
          setChecking(false);
        }
      } catch (error) {
        console.error("Admin authorization check failed:", error);

        if (active) {
          setAuthorized(false);
          setChecking(false);
        }
      }
    };

    verifyAdmin();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(() => {
      verifyAdmin();
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  if (checking) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50">
        <div className="text-center">
          <div className="mx-auto h-10 w-10 animate-spin rounded-full border-4 border-emerald-100 border-t-emerald-700" />
          <p className="mt-3 text-sm font-bold text-slate-500">
            Verifying administrator access...
          </p>
        </div>
      </div>
    );
  }

  if (!authorized) {
    return (
      <Navigate
        to="/login"
        state={{ from: location }}
        replace
      />
    );
  }

  return <Outlet />;
}

export default function AdminAppRouter() {
  return (
    <Routes>
      <Route
        path="/login"
        element={<AdminLogin />}
      />

      <Route element={<AdminProtectedRoute />}>
        <Route element={<Layout />}>
          <Route
            path="/"
            element={
              <Navigate
                to="/dashboard"
                replace
              />
            }
          />

          <Route
            path="/dashboard"
            element={<Dashboard />}
          />

          <Route
            path="/map"
            element={<Map />}
          />

          <Route
            path="/reports"
            element={<Reports />}
          />

          <Route
            path="/feedback"
            element={<Feedback />}
          />

          <Route
            path="/users"
            element={<Users />}
          />

          <Route
            path="/staff"
            element={<StaffAccounts />}
          />

          <Route
            path="/waste-weighing"
            element={<WasteWeighing />}
          />

          <Route
            path="/notifications"
            element={<Notifications />}
          />

          <Route
            path="/archive"
            element={<Archive />}
          />

          <Route
            path="/report/:id"
            element={<ReportDetails />}
          />

          <Route
            path="/completion-review/:completionId"
            element={<CompletionReview />}
          />
        </Route>
      </Route>

      <Route
        path="*"
        element={
          <Navigate
            to="/dashboard"
            replace
          />
        }
      />
    </Routes>
  );
}
