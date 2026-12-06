import { startDashboardSessionProbe } from "./lib/accountQueryScope";

if (/^\/app(?:\/|$)/.test(location.pathname)) startDashboardSessionProbe();
import("./bootstrap");
