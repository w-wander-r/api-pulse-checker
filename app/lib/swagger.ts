import { createSwaggerSpec } from "next-swagger-doc";

export const getApiDocs = async () =>
  createSwaggerSpec({
    apiFolder: "app/api",
    autoDoc: true,
    definition: {
      openapi: "3.0.0",
      info: { title: "API-PULSE", version: "1.0.0" },
      servers: [
        { url: "http://localhost:3000", description: "host" },
        { url: "http://host.docker.internal:3000", description: "from docker" },
      ],
      components: {
        securitySchemes: {
          bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
        },
      },
    },
  });