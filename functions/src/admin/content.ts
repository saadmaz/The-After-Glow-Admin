import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { z } from "zod";
import {
  articleInput,
  articleStatusInput,
  bannerInput,
  contentDraftInput,
  contentKey,
  contentSchemaFor,
  docId,
  type ContentKey,
  type PageContent,
} from "@shared/schemas";
import { sanitizeRichText, richTextWordCount } from "@shared/richtext";
import { collectMediaPaths } from "@shared/media";
import { estimateReadingMinutes, searchTokens } from "@shared/text";
import { db, col } from "../lib/firebase";
import { fail, parse } from "../lib/errors";
import { assertPerm } from "../lib/context";
import { audit, auditTx } from "../lib/audit";
import { action } from "./action";

function cleanContent(key: ContentKey, raw: unknown) {
  const data = parse(contentSchemaFor(key) as z.ZodType<unknown>, raw) as Record<string, unknown>;
  if (key.startsWith("page_")) {
    const page = data as PageContent;
    page.sections = page.sections.map((s) => ({ ...s, body: sanitizeRichText(s.body) as typeof s.body }));
  }
  return data;
}

const saveDraft = action("content.write", contentDraftInput, async (input, ctx) => {
  const data = cleanContent(input.key, input.data);
  const ref = col.contentDrafts().doc(input.key);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    tx.set(ref, {
      key: input.key,
      data,
      mediaPaths: [...collectMediaPaths(data)],
      draftVersion: Number(snap.get("draftVersion") ?? 0) + 1,
      publishedVersion: snap.get("publishedVersion") ?? 0,
      hasUnpublishedChanges: true,
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: ctx.uid,
    });
    auditTx(tx, ctx, { action: "content.draft_saved", targetType: "content", targetId: input.key, summary: `Saved draft of ${input.key}` });
  });
  return { ok: true };
});

const publish = action("content.publish", z.object({ key: contentKey }), async ({ key }, ctx) => {
  const draftRef = col.contentDrafts().doc(key);
  const pubRef = col.contentPublished().doc(key);
  return db.runTransaction(async (tx) => {
    const [draft, pub] = await Promise.all([tx.get(draftRef), tx.get(pubRef)]);
    if (!draft.exists) throw fail.conflict("Save a draft before publishing.");
    // Re-validate: the schema may have tightened since the draft was saved.
    const data = cleanContent(key, draft.get("data"));
    const version = Number(pub.get("version") ?? 0) + 1;
    const published = {
      key, data, version,
      mediaPaths: [...collectMediaPaths(data)],
      publishedAt: FieldValue.serverTimestamp(), publishedBy: ctx.uid,
      updatedAt: FieldValue.serverTimestamp(), updatedBy: ctx.uid,
    };
    tx.set(pubRef, published);
    tx.set(db.collection("contentVersions").doc(key).collection("versions").doc(String(version)), {
      data, version, publishedAt: FieldValue.serverTimestamp(), publishedBy: ctx.uid,
    });
    tx.update(draftRef, { publishedVersion: version, hasUnpublishedChanges: false });
    auditTx(tx, ctx, { action: "content.published", targetType: "content", targetId: key, summary: `Published ${key} (v${version})` });
    return { version };
  });
});

const discardDraft = action("content.write", z.object({ key: contentKey }), async ({ key }, ctx) => {
  const pub = await col.contentPublished().doc(key).get();
  if (!pub.exists) throw fail.conflict("Nothing has been published yet, so there's nothing to revert to.");
  await col.contentDrafts().doc(key).set({
    key, data: pub.get("data"), mediaPaths: pub.get("mediaPaths") ?? [],
    publishedVersion: pub.get("version"), hasUnpublishedChanges: false,
    updatedAt: FieldValue.serverTimestamp(), updatedBy: ctx.uid,
  }, { merge: true });
  await audit(ctx, { action: "content.draft_discarded", targetType: "content", targetId: key, summary: `Reverted draft of ${key} to published v${pub.get("version")}` });
  return { ok: true };
});

// ── banners ──────────────────────────────────────────────────────────────────
const saveBanner = action("content.write", bannerInput, async (input, ctx) => {
  if (input.status === "active") {
    assertPerm(ctx, "content.publish");
    if (!input.image) throw fail.invalid("An active banner needs an image.");
  }
  if (input.startAt != null && input.endAt != null && input.endAt <= input.startAt) throw fail.invalid("End date must be after the start date.");
  if (input.status === "active" && input.endAt != null && input.endAt <= Date.now()) throw fail.invalid("This banner's end date has already passed.");
  const ref = input.id ? col.banners().doc(input.id) : col.banners().doc();
  const prev = input.id ? await ref.get() : null;
  if (input.id && !prev?.exists) throw fail.notFound("Banner");
  // Editing or taking down a live banner changes the storefront immediately.
  if (prev?.get("status") === "active") assertPerm(ctx, "content.publish");
  const { id: _id, ...rest } = input;
  await ref.set({
    ...rest,
    startAt: input.startAt != null ? Timestamp.fromMillis(input.startAt) : null,
    endAt: input.endAt != null ? Timestamp.fromMillis(input.endAt) : null,
    mediaPaths: [...collectMediaPaths({ a: input.image, b: input.mobileImage })],
    updatedAt: FieldValue.serverTimestamp(), updatedBy: ctx.uid,
    ...(input.id ? {} : { createdAt: FieldValue.serverTimestamp() }),
  }, { merge: true });
  await audit(ctx, { action: input.id ? "banner.updated" : "banner.created", targetType: "banner", targetId: ref.id, summary: `${input.id ? "Updated" : "Created"} banner “${input.title}” (${input.status})` });
  return { id: ref.id };
});

const deleteBanner = action("content.write", z.object({ id: docId }), async ({ id }, ctx) => {
  const ref = col.banners().doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw fail.notFound("Banner");
  if (snap.get("status") === "active") assertPerm(ctx, "content.publish");
  await ref.delete();
  await audit(ctx, { action: "banner.deleted", targetType: "banner", targetId: id, summary: `Deleted banner “${snap.get("title")}”` });
  return { ok: true };
});

// ── journal ──────────────────────────────────────────────────────────────────
const saveArticle = action("content.write", articleInput, async (input, ctx) => {
  const ref = col.journal().doc(input.id);
  const snap = await ref.get();
  if (input.isNew && snap.exists) throw fail.exists("An article with this slug already exists.");
  if (!input.isNew && !snap.exists) throw fail.notFound("Article");
  // Saving a published article updates the live page, so it needs publish rights.
  if (!input.isNew && snap.get("status") === "published") assertPerm(ctx, "content.publish");
  const content = sanitizeRichText(input.content);
  const { isNew, id, ...rest } = input;
  const doc: Record<string, unknown> = {
    ...rest, slug: id, content,
    readingMinutes: estimateReadingMinutes(richTextWordCount(content)),
    relatedArticleIds: input.relatedArticleIds.filter((a) => a !== id),
    mediaPaths: [...collectMediaPaths({ f: input.featuredImage, content })],
    searchTokens: searchTokens({ words: [input.title, input.author, input.category, ...input.tags] }),
    updatedAt: FieldValue.serverTimestamp(), updatedBy: ctx.uid,
  };
  if (isNew) Object.assign(doc, { status: "draft", publishAt: null, publishedAt: null, createdAt: FieldValue.serverTimestamp() });
  await ref.set(doc, { merge: true });
  await audit(ctx, { action: isNew ? "article.created" : "article.updated", targetType: "article", targetId: id, summary: `${isNew ? "Created" : "Updated"} article “${input.title}”` });
  return { id };
});

const setArticleStatus = action("content.write", articleStatusInput, async (input, ctx) => {
  const ref = col.journal().doc(input.id);
  const snap = await ref.get();
  if (!snap.exists) throw fail.notFound("Article");
  const from = snap.get("status");
  if (input.status === "published" || input.status === "scheduled" || from === "published") assertPerm(ctx, "content.publish");
  const patch: Record<string, unknown> = { status: input.status, updatedAt: FieldValue.serverTimestamp(), updatedBy: ctx.uid };
  if (input.status === "scheduled") {
    if (input.publishAt == null || input.publishAt <= Date.now()) throw fail.invalid("Choose a future date and time to schedule.");
    patch["publishAt"] = Timestamp.fromMillis(input.publishAt);
  }
  if (input.status === "published") {
    if (!snap.get("featuredImage")) throw fail.conflict("Add a featured image before publishing.");
    patch["publishedAt"] = snap.get("publishedAt") ?? FieldValue.serverTimestamp();
    patch["publishedBy"] = ctx.uid;
    patch["publishAt"] = null;
  }
  await ref.update(patch);
  await audit(ctx, { action: `article.${input.status}`, targetType: "article", targetId: input.id, summary: `“${snap.get("title")}”: ${from} → ${input.status}`, changes: { status: { from, to: input.status } } });
  return { ok: true };
});

export const contentActions = {
  "content.saveDraft": saveDraft,
  "content.publish": publish,
  "content.discardDraft": discardDraft,
  "banners.save": saveBanner,
  "banners.delete": deleteBanner,
  "journal.save": saveArticle,
  "journal.setStatus": setArticleStatus,
};
