export function presentNotification(doc) {
  const j = doc.toJSON ? doc.toJSON() : doc;
  return {
    id: String(j.id ?? j._id),
    type: j.type,
    priority: j.priority,
    title: j.title,
    body: j.body,
    entity: j.entity?.kind ? { kind: j.entity.kind, id: String(j.entity.id) } : undefined,
    read: Boolean(j.readAt),
    createdAt: j.createdAt,
  };
}
