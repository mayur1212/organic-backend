import type { ErrorRequestHandler } from "express";

export class OrderError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export const handleError: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }

  if (error instanceof OrderError) {
    res.status(error.status).json({ success: false, message: error.message });
    return;
  }

  const status = error.status;
  if (Number.isInteger(status) && status >= 400 && status < 500) {
    res.status(status).json({ success: false, message: expressErrorMessage(status) });
    return;
  }

  console.error(error);
  res.status(500).json({ success: false, message: "Internal server error" });
};

function expressErrorMessage(status: number) {
  return status === 413 ? "Request body too large" : "Invalid request";
}
