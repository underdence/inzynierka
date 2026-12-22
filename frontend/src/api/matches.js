import { apiRequest } from "./client";

export const getMatchHistory = () => apiRequest("/matches/history");
