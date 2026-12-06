/**
 * Input schemas for every trusted write. Cloud Functions parse ALL client input with these;
 * the SPA uses the inferred types for its forms. Document shapes are described in
 * docs/admin/FIRESTORE_DATA_MAPPING.md.
 */
import { z } from "zod";
import { ORDER_STATUSES } from "./orders";
import { ROLES } from "./permissions";
import { SLUG_RE } from "./text";
import { isSafeHref, isSafeImageSrc } from "./urls";
import { COURIER_FIELDS } from "./courier";

// ── primitives ────────────────────────────────────────────────────────────────
export const slug = z.string().trim().min(1).max(80).regex(SLUG_RE, "Use lowercase letters, numbers and hyphens");
export const docId = z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/);
const text = (max: number) => z.string().trim().max(max);
const reqText = (max: number) => z.string().trim().min(1, "Required").max(max);
export const money = z.number().int("Whole rupees only").min(0).max(10_000_000);
export const millis = z.number().int().nullable();
const strList = (maxItems: number, maxLen = 80) => z.array(text(maxLen).min(1)).max(maxItems);
export const safeHref = z.string().trim().max(500).refine(isSafeHref, "Use a site path like /shop or an https:// link");

export const imageRef = z.object({
  path: z.string().max(500),
  url: z.string().max(2000).refine(isSafeImageSrc, "Image must be an https URL"),
  alt: text(300).default(""),
});
export type ImageRef = z.infer<typeof imageRef>;

export const cta = z.object({ label: reqText(60), href: safeHref }).nullable();
export const seo = z.object({
  title: text(70).default(""),
  description: text(170).default(""),
  canonicalUrl: z.string().trim().max(500).refine((v) => v === "" || /^https:\/\//.test(v), "Must be https://").nullable().default(null),
});
export const richDoc = z.object({ type: z.literal("doc"), content: z.array(z.any()) }).passthrough();

// ── catalogue ─────────────────────────────────────────────────────────────────
export const PRODUCT_TYPES = ["skincare", "fragrance", "body", "gift", "other"] as const;
export const PRODUCT_STATUSES = ["draft", "published", "archived"] as const;
export const AVAILABILITY = ["in_stock", "out_of_stock", "preorder", "discontinued"] as const;

export const skincareAttrs = z.object({
  skinTypes: strList(10),
  skinConcerns: strList(15),
  keyIngredients: strList(15),
  ingredients: text(4000),
  texture: text(80),
  usageFrequency: text(80),
  timeOfDay: z.array(z.enum(["am", "pm"])).max(2),
  size: text(40),
});
export const fragranceAttrs = z.object({
  family: text(60),
  topNotes: strList(15),
  heartNotes: strList(15),
  baseNotes: strList(15),
  scentProfile: text(300),
  concentration: z.enum(["", "parfum", "edp", "edt", "edc", "body_mist", "oil"]),
  sizes: strList(10, 20),
  occasions: strList(10),
  longevity: text(60).nullable(),
  projection: text(60).nullable(),
});

/** Product expiry as shown on the storefront's Authenticity card, e.g. "03 / 2027". */
export const EXPIRY_RE = /^(0[1-9]|1[0-2]) \/ \d{4}$/;
/** Where the product was imported from and which stock it is. Per product, not per variant. */
export const authenticityInput = z.object({
  boughtFrom: text(120).default(""),
  batch: text(60).default(""),
  expiry: z.string().trim().refine((v) => v === "" || EXPIRY_RE.test(v), "Use MM / YYYY, e.g. 03 / 2027").default(""),
});
export const emptyAuthenticity = () => ({ boughtFrom: "", batch: "", expiry: "" });

/**
 * Collection ids the storefront fills from product flags instead of a `collections` document
 * (new arrivals, best sellers, offers). A real collection can't take one of these slugs.
 */
export const VIRTUAL_COLLECTION_IDS = ["new", "bestsellers", "offers"] as const;

export const variantInput = z.object({
  id: z.string().trim().min(1).max(40).regex(/^[a-z0-9-]+$/),
  label: reqText(60),
  sku: text(60),
  price: money,
  salePrice: money.nullable(),
  /** Only used when the variant is first created; later changes go through inventory.adjust. */
  initialStock: z.number().int().min(0).max(1_000_000),
  available: z.boolean(),
  imagePath: z.string().max(500).nullable(),
  attributes: z.record(z.string().max(40), z.string().max(80)),
});

export const productInput = z
  .object({
    id: slug,
    isNew: z.boolean(),
    name: reqText(120),
    sku: text(60),
    shortDescription: text(300),
    description: text(5000),
    howToUse: text(2000),
    categoryId: slug,
    productType: z.enum(PRODUCT_TYPES),
    brand: text(80).nullable(),
    tags: strList(20, 40),
    benefits: strList(12, 160),
    price: money.refine((v) => v > 0, "Price must be above zero"),
    salePrice: money.nullable(),
    taxIncluded: z.boolean(),
    showDiscountBadge: z.boolean(),
    inventory: z.object({
      track: z.boolean(),
      initialStock: z.number().int().min(0).max(1_000_000),
      lowStockThreshold: z.number().int().min(0).max(100_000),
    }),
    availability: z.enum(AVAILABILITY),
    images: z.array(imageRef).max(12),
    video: z.object({ path: z.string().max(500), url: z.string().max(2000).refine(isSafeImageSrc) }).nullable(),
    flags: z.object({ featured: z.boolean(), bestseller: z.boolean(), newArrival: z.boolean() }),
    /** Country the product was imported from, e.g. "Korea". Empty means not set. */
    origin: text(60).default(""),
    authenticity: authenticityInput.default(emptyAuthenticity),
    /** Order in the storefront's best-sellers rail (lower first, unranked last). Stored as null unless `flags.bestseller`. */
    bestsellerRank: z.number().int().min(1).max(999).nullable().default(null),
    skincare: skincareAttrs.nullable(),
    fragrance: fragranceAttrs.nullable(),
    hasVariants: z.boolean(),
    variants: z.array(variantInput).max(20),
    /** Excluded items (e.g. gift sets) don't count toward the free-delivery threshold. */
    countsTowardFreeDelivery: z.boolean(),
    /** Hand-picked recommendations shown on the product page and in the bag. */
    related: z.object({
      completeRoutine: z.array(slug).max(8),
      pairsWith: z.array(slug).max(8),
      frequentlyBoughtTogether: z.array(slug).max(8),
      similar: z.array(slug).max(8),
    }),
  })
  .superRefine((p, ctx) => {
    for (const [k, ids] of Object.entries(p.related))
      if (ids.includes(p.id)) ctx.addIssue({ code: "custom", path: ["related", k], message: "A product can't recommend itself" });
    if (p.salePrice != null && p.salePrice >= p.price)
      ctx.addIssue({ code: "custom", path: ["salePrice"], message: "Sale price must be lower than the regular price" });
    if (p.hasVariants && p.variants.length === 0)
      ctx.addIssue({ code: "custom", path: ["variants"], message: "Add at least one variant or turn variants off" });
    const ids = new Set<string>();
    p.variants.forEach((v, i) => {
      if (ids.has(v.id)) ctx.addIssue({ code: "custom", path: ["variants", i, "id"], message: "Duplicate variant id" });
      ids.add(v.id);
      if (v.salePrice != null && v.salePrice >= v.price)
        ctx.addIssue({ code: "custom", path: ["variants", i, "salePrice"], message: "Sale price must be lower" });
    });
  });
export type ProductInput = z.infer<typeof productInput>;

export const productStatusInput = z.object({ ids: z.array(slug).min(1).max(100), status: z.enum(PRODUCT_STATUSES) });

/**
 * The colour of the words on a category's homepage card when it shows the category's own image: white (over a soft
 * dark wash) for darker photos, dark ink (over a soft white wash) for pale ones.
 */
export const CARD_TEXT_TONES = ["white", "dark"] as const;

export const categoryInput = z.object({
  id: slug,
  isNew: z.boolean(),
  name: reqText(80),
  parentId: slug.nullable(),
  description: text(1000),
  image: imageRef.nullable(),
  banner: imageRef.nullable(),
  displayOrder: z.number().int().min(0).max(10_000),
  productType: z.enum(PRODUCT_TYPES).nullable(),
  cardText: z.enum(CARD_TEXT_TONES).default("white"),
  status: z.enum(["active", "archived"]),
});
export type CategoryInput = z.infer<typeof categoryInput>;

export const collectionInput = z.object({
  id: slug,
  isNew: z.boolean(),
  name: reqText(80),
  description: text(1000),
  banner: imageRef.nullable(),
  productIds: z.array(slug).max(200),
  displayOrder: z.number().int().min(0).max(10_000),
  featured: z.boolean(),
  status: z.enum(["draft", "scheduled", "published", "archived"]),
  publishAt: millis,
  unpublishAt: millis,
}).superRefine((c, ctx) => {
  // Only new collections: an existing collection keeps its slug (the storefront never reads it, though).
  if (c.isNew && (VIRTUAL_COLLECTION_IDS as readonly string[]).includes(c.id))
    ctx.addIssue({ code: "custom", path: ["id"], message: `"${c.id}" is reserved: the storefront fills it automatically from product flags` });
});
export type CollectionInput = z.infer<typeof collectionInput>;

export const INVENTORY_REASONS = ["received", "damaged", "correction", "return"] as const;
export const inventoryAdjustInput = z.object({
  productId: slug,
  variantId: z.string().max(40).nullable(),
  mode: z.enum(["delta", "set"]),
  amount: z.number().int().min(-1_000_000).max(1_000_000),
  reason: z.enum(INVENTORY_REASONS),
  note: text(300).nullable(),
});

// ── orders ────────────────────────────────────────────────────────────────────
export const orderStatusInput = z.object({
  orderId: docId,
  to: z.enum(ORDER_STATUSES),
  reason: text(300).nullable(),
});
export const CONFIRMATION_OUTCOMES = ["no_answer", "wrong_number", "call_back_later", "customer_declined", "other"] as const;
export const confirmationAttemptInput = z.object({
  orderId: docId,
  outcome: z.enum(CONFIRMATION_OUTCOMES),
  note: text(300).nullable(),
});
export const orderNoteInput = z.object({ orderId: docId, body: reqText(2000) });
/** Courier hand-over details shown on the storefront's order tracking page. */
export const orderDeliveryInput = z.object({
  orderId: docId,
  courierName: text(40).nullable(),
  trackingNumber: z.string().trim().max(60).regex(/^[A-Za-z0-9 ./-]*$/, "Letters, numbers, spaces, . / - only").nullable(),
  estimatedDeliveryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").nullable(),
});
export const orderExportInput = z.object({
  orderIds: z.array(docId).min(1).max(500),
  templateId: z.string().max(40),
  markCourier: z.boolean(),
});

// ── content ───────────────────────────────────────────────────────────────────
export const heroSlide = z.object({
  id: z.string().max(40),
  heading: reqText(120),
  text: text(300),
  desktopImage: imageRef.nullable(),
  mobileImage: imageRef.nullable(),
  primaryCta: cta,
  secondaryCta: cta,
  background: z.enum(["light-gradient", "dark-gradient", "none"]),
  enabled: z.boolean(),
});
export const HOME_SECTION_TYPES = [
  "categories",
  "bestsellers",
  "skincare_editorial",
  "fragrance_campaign",
  "brand_story",
  "reviews",
  "journal",
  "newsletter",
  "collection",
  "custom",
] as const;
export const homeSection = z.object({
  id: z.string().max(40),
  type: z.enum(HOME_SECTION_TYPES),
  enabled: z.boolean(),
  eyebrow: text(60),
  heading: text(120),
  text: text(600),
  productIds: z.array(slug).max(12),
  collectionId: slug.nullable(),
  image: imageRef.nullable(),
  cta: cta,
});
export const homepageContent = z.object({
  hero: z.array(heroSlide).max(5),
  sections: z.array(homeSection).max(15),
});
export type HomepageContent = z.infer<typeof homepageContent>;
export type HomeSection = z.infer<typeof homeSection>;
export type HeroSlide = z.infer<typeof heroSlide>;

export const navItem = z.object({
  id: z.string().max(40),
  label: reqText(40),
  href: safeHref,
  parentId: z.string().max(40).nullable(),
  order: z.number().int().min(0).max(1000),
  active: z.boolean(),
  megaMenu: z.boolean(),
});
export const navigationContent = z.object({ items: z.array(navItem).max(60) });
export type NavigationContent = z.infer<typeof navigationContent>;

export const pageSection = z.object({
  id: z.string().max(40),
  heading: text(160),
  body: richDoc,
  image: imageRef.nullable(),
  quote: text(400).nullable(),
});
export const pageContent = z.object({
  title: reqText(120),
  intro: text(1000),
  sections: z.array(pageSection).max(30),
  cta: cta,
  seo,
});
export type PageContent = z.infer<typeof pageContent>;

export const PAGE_KEYS = [
  "page_our-story",
  "page_about",
  "page_contact",
  "page_faq",
  "page_shipping",
  "page_returns",
  "page_privacy",
  "page_terms",
] as const;
export const CONTENT_KEYS = ["homepage", "navigation", ...PAGE_KEYS] as const;
export type ContentKey = (typeof CONTENT_KEYS)[number];

export const contentKey = z.enum(CONTENT_KEYS);
export const contentDraftInput = z.object({ key: contentKey, data: z.unknown() });

export function contentSchemaFor(key: ContentKey) {
  if (key === "homepage") return homepageContent;
  if (key === "navigation") return navigationContent;
  return pageContent;
}

export const bannerInput = z.object({
  id: docId.nullable(),
  title: reqText(120),
  description: text(400),
  image: imageRef.nullable(),
  mobileImage: imageRef.nullable(),
  cta: cta,
  placement: z.enum(["announcement", "home", "shop"]),
  startAt: millis,
  endAt: millis,
  status: z.enum(["draft", "active", "inactive"]),
  displayOrder: z.number().int().min(0).max(1000),
});

export const ARTICLE_STATUSES = ["draft", "scheduled", "published", "archived"] as const;
export const articleInput = z.object({
  id: slug,
  isNew: z.boolean(),
  title: reqText(160),
  subtitle: text(300),
  featuredImage: imageRef.nullable(),
  author: text(80),
  category: text(60),
  tags: strList(15, 40),
  content: richDoc,
  relatedProductIds: z.array(slug).max(8),
  relatedArticleIds: z.array(slug).max(6),
  seo,
});
export type ArticleInput = z.infer<typeof articleInput>;
export const articleStatusInput = z.object({
  id: slug,
  status: z.enum(ARTICLE_STATUSES),
  publishAt: millis,
});

// ── marketing ─────────────────────────────────────────────────────────────────
export const REVIEW_STATUSES = ["pending", "approved", "rejected", "flagged", "removed"] as const;
export const reviewModerateInput = z.object({
  id: docId,
  to: z.enum(["approved", "rejected", "flagged", "removed"]),
  reason: text(300).nullable(),
});

export const discountInput = z
  .object({
    code: z.string().trim().toUpperCase().min(3).max(30).regex(/^[A-Z0-9_-]+$/, "Letters, numbers, - and _ only"),
    isNew: z.boolean(),
    description: reqText(160),
    type: z.enum(["percent", "fixed"]),
    value: z.number().int().min(1).max(10_000_000),
    kind: z.enum(["standard", "bundle"]),
    bundleMinItems: z.number().int().min(2).max(20).nullable(),
    eligibleProductIds: z.array(slug).max(200),
    eligibleCategoryIds: z.array(slug).max(50),
    eligibleCollectionIds: z.array(slug).max(50),
    minOrderValue: money,
    automatic: z.boolean(),
    active: z.boolean(),
    startAt: millis,
    endAt: millis,
    usageLimit: z.number().int().min(1).nullable(),
    perCustomerLimit: z.number().int().min(1).nullable(),
    showOnStorefront: z.boolean(),
    publicLabel: text(80).nullable(),
  })
  .superRefine((d, ctx) => {
    if (d.type === "percent" && d.value > 100)
      ctx.addIssue({ code: "custom", path: ["value"], message: "A percentage can't exceed 100" });
    if (d.kind === "bundle" && d.bundleMinItems == null)
      ctx.addIssue({ code: "custom", path: ["bundleMinItems"], message: "Set the minimum items for a bundle" });
    if (d.startAt != null && d.endAt != null && d.endAt <= d.startAt)
      ctx.addIssue({ code: "custom", path: ["endAt"], message: "End must be after start" });
  });
export type DiscountInput = z.infer<typeof discountInput>;

export const giftBoxInput = z.object({
  id: docId.nullable(),
  name: reqText(80),
  finish: text(60),
  description: text(500),
  image: imageRef.nullable(),
  price: money,
  eligibleCategoryIds: z.array(slug).max(50),
  eligibleProductIds: z.array(slug).max(200),
  messageCardOptions: strList(10, 120),
  allowCustomMessage: z.boolean(),
  active: z.boolean(),
  displayOrder: z.number().int().min(0).max(1000),
});
export type GiftBoxInput = z.infer<typeof giftBoxInput>;

export const newsletterStatusInput = z.object({ id: docId, status: z.enum(["subscribed", "unsubscribed"]) });
export const newsletterExportInput = z.object({ status: z.enum(["subscribed", "unsubscribed", "all"]) });

// ── media ─────────────────────────────────────────────────────────────────────
export const MEDIA_FOLDERS = [
  "products",
  "categories",
  "collections",
  "homepage",
  "campaigns",
  "journal",
  "brand",
  "gift-boxes",
  "reviews",
] as const;
export type MediaFolder = (typeof MEDIA_FOLDERS)[number];
export const MEDIA_MAX_BYTES = 10 * 1024 * 1024;
export const mediaRegisterInput = z.object({
  path: z.string().max(500).refine((p) => MEDIA_FOLDERS.some((f) => p.startsWith(`${f}/`)), "Unknown folder"),
  url: z.string().max(2000).refine(isSafeImageSrc),
  folder: z.enum(MEDIA_FOLDERS),
  contentType: z.string().regex(/^(image|video)\/[a-z0-9.+-]+$/),
  size: z.number().int().min(1).max(MEDIA_MAX_BYTES * 5),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  label: text(120),
  alt: text(300),
});
export const mediaUpdateInput = z.object({ id: docId, label: text(120), alt: text(300) });

// ── settings ──────────────────────────────────────────────────────────────────
export const publicSettingsInput = z.object({
  business: z.object({
    name: reqText(80),
    logo: imageRef.nullable(),
    email: z.union([z.literal(""), z.email().max(200)]),
    phone: text(30),
    whatsapp: z.string().trim().max(20).regex(/^\d*$/, "Digits only, with country code (e.g. 94771234567)"),
    address: text(300),
    social: z.object({
      instagram: z.union([z.literal(""), safeHref]),
      facebook: z.union([z.literal(""), safeHref]),
      tiktok: z.union([z.literal(""), safeHref]),
    }),
  }),
  currency: z.object({ code: z.literal("LKR"), symbol: text(8) }),
  delivery: z.object({
    enabled: z.boolean(),
    freeThreshold: money.nullable(),
    defaultFee: money,
    districtFees: z.record(z.string().max(60), money),
    cityFees: z.record(z.string().max(60), money),
    estimatedMessage: text(200),
  }),
  checkout: z.object({
    codEnabled: z.boolean(),
    requireEmail: z.boolean(),
    requireDistrict: z.boolean(),
    instructions: text(500),
    successMessage: text(500),
    /** Most units of one item per order (legacy `max_quantity_per_item`). */
    maxQtyPerItem: z.number().int().min(1).max(100),
  }),
});
export type PublicSettings = z.infer<typeof publicSettingsInput>;

export const courierTemplateInput = z.object({
  id: z.string().min(1).max(40).regex(/^[a-z0-9-]+$/),
  name: reqText(40),
  columns: z
    .array(
      z.object({
        header: reqText(60),
        field: z.enum(Object.keys(COURIER_FIELDS) as [keyof typeof COURIER_FIELDS, ...(keyof typeof COURIER_FIELDS)[]]),
      }),
    )
    .min(1)
    .max(40),
});
export const privateSettingsInput = z.object({
  couriers: z.array(courierTemplateInput).max(10),
  notificationEmails: z.array(z.email()).max(10),
});
export type PrivateSettings = z.infer<typeof privateSettingsInput>;

// ── team ──────────────────────────────────────────────────────────────────────
export const teamInviteInput = z.object({
  email: z.email().max(200).transform((e) => e.toLowerCase()),
  displayName: reqText(80),
  role: z.enum(ROLES),
});
export const teamRoleInput = z.object({ uid: docId, role: z.enum(ROLES) });
export const teamDisableInput = z.object({ uid: docId, disabled: z.boolean() });
export const teamUidInput = z.object({ uid: docId });

// ── storefront (public callables) ─────────────────────────────────────────────
export const cartLineInput = z.object({
  productId: slug,
  variantId: z.string().max(40).nullable().default(null),
  qty: z.number().int().min(1).max(100),
});
export const SRI_LANKA_DISTRICTS = [
  "Ampara", "Anuradhapura", "Badulla", "Batticaloa", "Colombo", "Galle", "Gampaha", "Hambantota",
  "Jaffna", "Kalutara", "Kandy", "Kegalle", "Kilinochchi", "Kurunegala", "Mannar", "Matale",
  "Matara", "Monaragala", "Mullaitivu", "Nuwara Eliya", "Polonnaruwa", "Puttalam", "Ratnapura",
  "Trincomalee", "Vavuniya",
] as const;
export const quoteCartInput = z.object({
  items: z.array(cartLineInput).min(1).max(50),
  discountCode: z.string().trim().toUpperCase().max(30).nullable().default(null),
  city: text(80).nullable().default(null),
  district: z.enum(SRI_LANKA_DISTRICTS).nullable().default(null),
  giftBoxId: docId.nullable().default(null),
  customerPhone: z.string().trim().max(20).nullable().default(null),
});
export const placeOrderInput = quoteCartInput.extend({
  customer: z.object({
    name: z.string().trim().min(2).max(100),
    phone: z.string().trim().regex(/^[0-9+\s-]{9,15}$/, "Enter a valid phone number"),
    email: z.union([z.literal(""), z.email().max(255)]),
  }),
  recipient: z.object({ name: z.string().trim().min(2).max(100), phone: z.string().trim().regex(/^[0-9+\s-]{9,15}$/) }).nullable().default(null),
  shipping: z.object({
    address: z.string().trim().min(5).max(300),
    city: z.string().trim().min(2).max(80),
    district: z.enum(SRI_LANKA_DISTRICTS).nullable(),
    instructions: text(300).nullable(),
  }),
  giftMessage: text(300).nullable().default(null),
  customerNote: text(500).nullable().default(null),
  paymentMethod: z.literal("cod"),
  /** Client-generated id so a retried submit can't create a duplicate order. */
  idempotencyKey: z.string().min(16).max(64).regex(/^[A-Za-z0-9_-]+$/),
});
export const newsletterSubscribeInput = z.object({
  email: z.email().max(255).transform((e) => e.trim().toLowerCase()),
  consent: z.literal(true),
  source: z.enum(["footer", "homepage", "checkout", "popup"]).default("footer"),
});
/** Public order tracking: needs the reference AND the phone used at checkout. */
export const trackOrderInput = z.object({
  reference: z.string().trim().min(1).max(40),
  phone: z.string().trim().min(1).max(30),
});
export const submitReviewInput = z.object({
  productId: slug,
  rating: z.number().int().min(1).max(5),
  title: text(120),
  body: z.string().trim().min(10).max(3000),
  customerName: z.string().trim().min(2).max(80),
  orderNumber: z.string().trim().max(20).nullable().default(null),
  phone: z.string().trim().max(20).nullable().default(null),
});
