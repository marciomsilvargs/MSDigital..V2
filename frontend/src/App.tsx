import { lazy } from "react";
import { Routes, Route, Navigate } from "react-router-dom";
import { Toaster } from "@/components/ui/sonner";
import RequireAuth from "@/components/require-auth";
import AppShell from "@/components/app-shell";
import Login from "@/pages/login";
const Dashboard = lazy(() => import("@/pages/dashboard"));
const Companies = lazy(() => import("@/pages/companies"));
const ConnectionPage = lazy(() => import("@/pages/connection"));
const Stories = lazy(() => import("@/pages/stories"));
const Inbox = lazy(() => import("@/pages/inbox"));
const Comments = lazy(() => import("@/pages/comments"));
const Automations = lazy(() => import("@/pages/automations"));
const Reports = lazy(() => import("@/pages/reports"));
const Assistant = lazy(() => import("@/pages/assistant"));
import Privacy from "@/pages/privacy";

// Pages inside the shell load on demand (React Flow, calendars, charts stay
// out of the login bundle). One <Route> per page in src/pages; BrowserRouter already wraps this in main.tsx.
export default function App() {
  return (
    <>
    <Toaster position="top-right" theme="dark" />
    <Routes>
      <Route path="/" element={<Login />} />
      <Route path="/login" element={<Navigate to="/" replace />} />
      <Route path="/privacy" element={<Privacy />} />
      <Route path="/politica-de-privacidade" element={<Privacy />} />
      <Route
        element={
          <RequireAuth>
            <AppShell />
          </RequireAuth>
        }
      >
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/companies" element={<Companies />} />
        <Route path="/connection" element={<ConnectionPage />} />
        <Route path="/stories" element={<Stories />} />
        <Route path="/inbox" element={<Inbox />} />
        <Route path="/comments" element={<Comments />} />
        <Route path="/automations" element={<Automations />} />
        <Route path="/assistant" element={<Assistant />} />
        <Route path="/reports" element={<Reports />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </>
  );
}

