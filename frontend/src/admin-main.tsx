// Production entry for admin.html (served at /admin and /__preview). Kept separate from
// main.tsx so none of the admin code ships with the public site.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "virtual:fonts";
import "./styles/index.css";
import AdminRoot from "./admin/AdminRoot";

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root element");

createRoot(root).render(
  <StrictMode>
    <AdminRoot path={window.location.pathname} />
  </StrictMode>,
);
