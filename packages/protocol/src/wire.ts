// SPDX-License-Identifier: Apache-2.0

// What goes over the wire, as both sides check it. The OPAQUE messages are base64url strings, exactly as
// @serenity-kit/opaque writes them; what is inside them is for that library to judge.
import * as v from 'valibot';

const opaqueMessage = v.pipe(v.string(), v.maxLength(1024), v.regex(/^[\w-]+$/));
const flowId = v.pipe(v.string(), v.maxLength(64));

/** Every error, whatever the endpoint. `code` is for programs, `message` for people. */
export const ErrorBody = v.object({
  error: v.object({ code: v.string(), message: v.string() }),
});
export type ErrorBody = v.InferOutput<typeof ErrorBody>;

/** `GET /auth/state` */
export const AuthState = v.object({
  needsSetup: v.boolean(),
  signedIn: v.boolean(),
  username: v.optional(v.string()),
  brand: v.object({ name: v.string() }),
});
export type AuthState = v.InferOutput<typeof AuthState>;

/** `POST /auth/setup/start` */
export const SetupStartRequest = v.object({
  setupToken: v.string(),
  username: v.string(),
  registrationRequest: opaqueMessage,
});
export type SetupStartRequest = v.InferOutput<typeof SetupStartRequest>;

export const SetupStartResponse = v.object({ flowId, registrationResponse: opaqueMessage });
export type SetupStartResponse = v.InferOutput<typeof SetupStartResponse>;

/** `POST /auth/setup/finish` */
export const SetupFinishRequest = v.object({ flowId, registrationRecord: opaqueMessage });
export type SetupFinishRequest = v.InferOutput<typeof SetupFinishRequest>;

/** `POST /auth/login/start` */
export const LoginStartRequest = v.object({
  username: v.string(),
  startLoginRequest: opaqueMessage,
});
export type LoginStartRequest = v.InferOutput<typeof LoginStartRequest>;

export const LoginStartResponse = v.object({ flowId, loginResponse: opaqueMessage });
export type LoginStartResponse = v.InferOutput<typeof LoginStartResponse>;

/** `POST /auth/login/finish` */
export const LoginFinishRequest = v.object({ flowId, finishLoginRequest: opaqueMessage });
export type LoginFinishRequest = v.InferOutput<typeof LoginFinishRequest>;
