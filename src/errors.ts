import type { FastifyError, FastifyInstance } from "fastify";

export class AppError extends Error {
  constructor(
    public statusCode: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export function registerErrorHandling(app: FastifyInstance) {
  app.setErrorHandler<FastifyError | AppError>((err, req, reply) => {
    if (err instanceof AppError) {
      return reply.status(err.statusCode).send({
        error: { code: err.code, message: err.message, details: err.details },
      });
    }

    if (err.validation) {
      return reply.status(400).send({
        error: { code: "VALIDATION_ERROR", message: err.message, details: err.validation },
      });
    }

    const status = err.statusCode ?? 500;
    if (status >= 500) req.log.error(err);

    return reply.status(status).send({
      error: {
        code: status >= 500 ? "INTERNAL_ERROR" : "BAD_REQUEST",
        message: status >= 500 ? "Something went wrong" : err.message,
      },
    });
  });

  app.setNotFoundHandler((req, reply) =>
    reply.status(404).send({
      error: { code: "NOT_FOUND", message: `Route ${req.method} ${req.url} not found` },
    }),
  );
}