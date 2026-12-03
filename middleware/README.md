# Asset-service HTTP middleware

`cors.js` selects the asset profile of `@fracto/sdk/utils/Cors.js` for validated
credentialed UI-origin response headers and preflight handling. It preserves
explicit media range/conditional request and exposed response header names.
It includes PATCH for catalog attribution edits. Individual routes retain their
authentication and mutation-origin validation; CORS does not authorize a request.
