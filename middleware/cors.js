import { create_service_cors } from "@fracto/sdk/utils/Cors.js";

// Retain the asset profile's mutation methods and credentialed media range headers.
export const asset_cors = create_service_cors({
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allow_headers: [
    "Content-Type",
    "X-Requested-With",
    "X-Fracto-Service-Token",
    "Range",
    "If-None-Match",
    "If-Modified-Since",
    "If-Range",
  ],
  expose_headers: ["Accept-Ranges", "Content-Range", "Content-Length", "ETag"],
});
