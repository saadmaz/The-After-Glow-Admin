/** The slice of firebase-admin/storage the media actions use, backed by a Cloudflare R2 bucket. */
let bucket: any = null;
export const setBucket = (b: unknown) => { bucket = b; };

const need = () => {
  if (!bucket) throw new Error("R2 bucket binding MEDIA is not configured");
  return bucket;
};

export const getStorage = () => ({
  bucket: () => ({
    file: (path: string) => ({
      exists: async () => [(await need().head(path)) !== null],
      getMetadata: async () => {
        const o = await need().head(path);
        return [{ contentType: o?.httpMetadata?.contentType, size: o?.size }];
      },
      delete: async () => { await need().delete(path); },
    }),
  }),
});
