import { useMemo } from "react";
import type { PrivateSettings, PublicSettings } from "@shared/schemas";
import { DEFAULT_COURIER_TEMPLATES } from "@shared/courier";
import { useDocument } from "@/lib/data";
import { useAdminAction } from "@/lib/api";
import type { PrivateSettingsDoc, PublicSettingsDoc } from "@/lib/types";

/** Defaults match what the storefront hardcodes today (free delivery from LKR 15,000, otherwise LKR 400). */
export const DEFAULT_PUBLIC_SETTINGS: PublicSettings = {
  business: { name: "The After Glow", logo: null, email: "", phone: "", whatsapp: "", address: "", social: { instagram: "", facebook: "", tiktok: "" } },
  currency: { code: "LKR", symbol: "LKR" },
  delivery: { enabled: true, freeThreshold: 15000, defaultFee: 400, districtFees: {}, cityFees: {}, estimatedMessage: "Islandwide delivery in 2–4 working days." },
  checkout: { codEnabled: true, requireEmail: true, requireDistrict: false, instructions: "", successMessage: "Thank you! We'll call you to confirm your order before dispatch.", maxQtyPerItem: 20 },
};

/** Builds a complete PublicSettings object from the stored doc (missing fields fall back to defaults). */
export function mergePublic(doc: Partial<PublicSettingsDoc> | null | undefined): PublicSettings {
  const d = DEFAULT_PUBLIC_SETTINGS;
  const b = doc?.business;
  return {
    business: {
      name: b?.name ?? d.business.name,
      logo: b?.logo ?? null,
      email: b?.email ?? "",
      phone: b?.phone ?? "",
      whatsapp: b?.whatsapp ?? "",
      address: b?.address ?? "",
      social: { ...d.business.social, ...(b?.social ?? {}) },
    },
    currency: { code: "LKR", symbol: doc?.currency?.symbol ?? d.currency.symbol },
    delivery: { ...d.delivery, ...(doc?.delivery ?? {}), districtFees: { ...(doc?.delivery?.districtFees ?? {}) }, cityFees: { ...(doc?.delivery?.cityFees ?? {}) } },
    checkout: { ...d.checkout, ...(doc?.checkout ?? {}) },
  };
}

export function usePublicSettings() {
  const q = useDocument<PublicSettingsDoc>("settings/public");
  const data = useMemo(() => (q.isSuccess ? mergePublic(q.data) : null), [q.isSuccess, q.data]);
  return { ...q, settings: data, exists: !!q.data };
}

export function usePrivateSettings(enabled = true) {
  const q = useDocument<PrivateSettingsDoc>("settings/private", { enabled });
  const data = useMemo<PrivateSettings | null>(
    () => (q.isSuccess ? { couriers: q.data?.couriers?.length ? q.data.couriers : DEFAULT_COURIER_TEMPLATES, notificationEmails: q.data?.notificationEmails ?? [] } : null),
    [q.isSuccess, q.data],
  );
  return { ...q, settings: data };
}

export function useSavePublicSettings(success = "Settings saved") {
  return useAdminAction<PublicSettings>("settings.savePublic", { success, invalidate: [["doc", "settings/public"]] });
}
