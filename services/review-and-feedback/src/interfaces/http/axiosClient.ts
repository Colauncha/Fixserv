import axios, { AxiosInstance } from "axios";
import { internalServiceKey } from "../../infrastructure/clients/internalKey";

export function createAxiosClient(baseURL: string): AxiosInstance {
  const instance = axios.create({
    baseURL,
    timeout: 8000,
    headers: {
      "X-Internal-Service": "true",
      // proof for internal-only routes (rating updates in service- and user-management)
      "x-internal-key": internalServiceKey(),
      "Content-Type": "application/json",
      "Service-Name": "review-service",
    },
  });

  instance.interceptors.response.use(
    (response) => response,
    (error: any) => {
      if (error.response) {
        // Handle specific status codes
        if (error.response.status === 404) {
          return Promise.reject(new Error("Resource not found"));
        }
        if (error.response.status === 401) {
          return Promise.reject(new Error("Unauthorized"));
        }
      }
      return Promise.reject(error);
    },
  );

  return instance;
}
