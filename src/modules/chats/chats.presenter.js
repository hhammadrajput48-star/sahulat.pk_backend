// Never expose storage keys: images are fetched through POST /files/sign (kind "chat.image").
export function presentMessage(m) {
  const j = m.toJSON ? m.toJSON() : m;
  return {
    id: String(j.id ?? j._id),
    chat: String(j.chat),
    sender: j.sender ? String(j.sender) : null,
    type: j.type,
    body: j.body,
    ...(j.attachment
      ? {
          attachment: {
            originalName: j.attachment.originalName,
            mimeType: j.attachment.mimeType,
            bytes: j.attachment.bytes,
          },
        }
      : {}),
    clientMessageId: j.clientMessageId,
    readBy: (j.readBy ?? []).map((r) => ({ user: String(r.user), at: r.at })),
    createdAt: j.createdAt,
  };
}

export function presentChat(chat, { userId, names }) {
  const j = chat.toJSON ? chat.toJSON() : chat;
  const unread = chat.unreadCounts?.get?.(String(userId)) ?? j.unreadCounts?.[userId] ?? 0;
  return {
    id: String(j.id ?? j._id),
    type: j.type,
    booking: j.booking ? String(j.booking) : undefined,
    project: j.project ? String(j.project) : undefined,
    participants: (j.participants ?? []).map((id) => ({
      id: String(id),
      fullName: names?.get(String(id)) ?? 'User',
    })),
    lastMessage: j.lastMessage,
    unreadCount: unread,
    isClosed: Boolean(j.isClosed),
  };
}
