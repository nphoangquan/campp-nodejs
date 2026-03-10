# Camp - Optimization Backlog

Danh sach cac toi uu nen lam khi deploy thuc te. Luu lai de thuc hien sau.

---

## Da hoan thanh

- N+1 fix: getUnreadCounts (aggregation thay N countDocuments)
- Bulk: reorderChannels (bulkWrite thay loop update)
- Cursor pagination: getMessages, getDirectMessages (before = messageId)
- lean() cho read-heavy endpoints
- Index: channelId + _id cho messages

---

## Can lam khi deploy

### Uu tien cao

| Thu tu | Toi uu | Mo ta ngan |
|--------|--------|------------|
| 1 | Response compression | Them `compression()` middleware (gzip). Giam 50-70% payload JSON. |
| 2 | Rate limit headers | Dat `standardHeaders: 'draft-6'` trong express-rate-limit. Tra RateLimit-Limit, Remaining, Reset. |
| 3 | Cursor getServerMembers | Thay offset bang `after` (userId). Tranh skip cham khi server lon. |

### Uu tien thap (khi can)

| Toi uu | Mo ta |
|--------|-------|
| Batch API | Chi can neu co flow load nhieu server cung luc. Hien tai khong can. |
| Redis cache | Chi khi DB bottleneck, traffic cao. Premature neu chua scale. |

---

## Tham chieu

- `docs/standards/code.md` - Quy tac code
- `docs/progress.md` - Tien do phat trien
