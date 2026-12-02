import type { InstructionMap } from "../shared/map.ts";

export type RegisterRoute = (
  path: string,
  handler: (context: { body: unknown; map: InstructionMap | undefined }) => unknown | Promise<unknown>,
) => void;

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
