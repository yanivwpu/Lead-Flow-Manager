import { startDashboardSessionProbe } from "./lib/accountQueryScope";
import { initMobileDiagnostics } from "./lib/mobileDiagnostics";

initMobileDiagnostics();
if (/^\/app(?:\/|$)/.test(location.pathname)) startDashboardSessionProbe();
import("./bootstrap");
