/** The one "is this agentnet?" test for a GET /v1/health body (spec/openapi.yaml; fixture spec/health-identity.fixture.json). */
export const isAgentnetHealth = (body: unknown): boolean => !!body && typeof body === "object" && !Array.isArray(body) && (body as { name?: unknown }).name === "agentnet";
