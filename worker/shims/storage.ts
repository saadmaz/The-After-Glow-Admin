import { HttpsError } from "./https";
const unavailable = () => {
  throw new HttpsError("failed-precondition", "File uploads need Firebase Storage, which isn't available on the free plan. Use an image URL instead.");
};
export const getStorage = () => ({ bucket: () => ({ file: () => ({ exists: unavailable, getMetadata: unavailable, delete: unavailable }) }) });
