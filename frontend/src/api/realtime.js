import { io } from "socket.io-client";
import { API_URL } from "./client";

export function createDuelSocket() {
  return io(`${API_URL}/realtime`, {
    autoConnect: false,
    withCredentials: true,
    timeout: 10000,
  });
}
