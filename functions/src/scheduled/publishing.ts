import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { logger } from "firebase-functions/v2";
import { db, col, REGION, TIME_ZONE } from "../lib/firebase";

async function update(q: FirebaseFirestore.Query, patch: (d: FirebaseFirestore.QueryDocumentSnapshot) => Record<string, unknown>, action: string) {
  const snap = await q.limit(400).get();
  if (snap.empty) return 0;
  const batch = db.batch();
  for (const d of snap.docs) {
    batch.update(d.ref, patch(d));
    batch.set(col.audit().doc(), {
      actorId: "system", actorEmail: "scheduler", actorRole: "system", action,
      targetType: d.ref.parent.id, targetId: d.id, summary: `${action} by schedule`, changes: null, createdAt: FieldValue.serverTimestamp(),
    });
  }
  await batch.commit();
  return snap.size;
}

/** Runs the publication schedule: scheduled content goes live, expired campaigns stop showing. */
export async function runSchedules(now = Timestamp.now()) {
  const results = {
    articles: await update(col.journal().where("status", "==", "scheduled").where("publishAt", "<=", now), () => ({ status: "published", publishedAt: FieldValue.serverTimestamp(), publishAt: null }), "article.published"),
    collectionsPublished: await update(col.collections().where("status", "==", "scheduled").where("publishAt", "<=", now), () => ({ status: "published", publishedAt: FieldValue.serverTimestamp() }), "collection.published"),
    collectionsEnded: await update(col.collections().where("status", "==", "published").where("unpublishAt", "<=", now), () => ({ status: "archived" }), "collection.archived"),
    bannersExpired: await update(col.banners().where("status", "==", "active").where("endAt", "<=", now), () => ({ status: "expired" }), "banner.expired"),
    promotionsEnded: 0,
  };
  // Remove ended promotions from the public mirror.
  const ended = await col.promotionsPublic().where("endAt", "<=", now).limit(200).get();
  if (!ended.empty) {
    const b = db.batch();
    ended.docs.forEach((d) => b.delete(d.ref));
    await b.commit();
    results.promotionsEnded = ended.size;
  }
  return results;
}

export const publishScheduled = onSchedule({ schedule: "every 15 minutes", timeZone: TIME_ZONE, region: REGION }, async () => {
  const results = await runSchedules();
  logger.info("schedules", results);
});
