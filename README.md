# Sports Arena – Sports Venue Booking & Management Platform

> Single source of truth for humans, Claude and GitHub Copilot.
> Read this file fully before generating or changing any code.

---

## 1. Product Summary

A Cult.fit-style platform for a multi-sport venue in **Chhindwara, Madhya Pradesh, India** (a developing tier-2/3 city; see §21 for what that changes).

**Launch sport:** Badminton (3-4 courts, flat **₹300/hr** at launch; prices are admin-configurable and must be validated against local courts).
**Later:** Swimming pool (2,000 sq ft water area), table tennis, snooker, air hockey, box-cricket/football turf.
**Also:** Kids' academy (coaching batches), evenings and weekends only (no school-hours sessions; venue is far from schools).

**Deliverables**

1. Marketing website (public landing + sports + pricing + contact)
2. Customer web app (book, pay, manage membership)
3. Customer mobile app (Android first, iOS later)
4. Admin and staff panel (web) including a staff QR-scan mode (mobile)

**Owner is a software engineer.** AI assistants (Claude, Copilot) write most code; the owner reviews, tests, deploys.

---

## 2. Goals and Non-Goals

**Goals (v1):** online + counter booking with zero double-booking; UPI payments and cash entry; QR check-in; memberships; first-booking offer; admin visibility of revenue and utilisation; kids' academy in a later phase.

**Non-goals (v1):** face recognition; multi-venue/franchise; tournament brackets; in-app chat; e-commerce/merch; dynamic AI pricing.

---

## 3. User Roles

| Role       | Capabilities                                                                           |
| ---------- | -------------------------------------------------------------------------------------- |
| `customer` | Browse, book, pay, cancel, view QR, buy membership, manage profile and (later) children |
| `member`   | A customer with an active membership (longer booking window, discounted/included hours) |
| `parent`   | A customer who also manages child profiles and academy enrolments                      |
| `staff`    | Scan QR, create walk-in/cash bookings, mark no-shows, view today's schedule            |
| `coach`    | See own batches and rosters, mark attendance, add progress notes                       |
| `admin`    | Everything: pricing, plans, coupons, courts, reports, user management, refunds         |

Roles are stored in `user_roles` (a user can hold several). Authorization is enforced in **Postgres RLS + server functions**, never only in the client.

---

## 4. Tech Stack (decided – do not swap without discussion)

| Layer                             | Choice                                                                                           | Why                                      |
| --------------------------------- | ------------------------------------------------------------------------------------------------ | ---------------------------------------- |
| Language                          | **TypeScript everywhere**                                                                        | One language, best AI-assistant accuracy |
| Monorepo                          | **pnpm workspaces + Turborepo**                                                                  | Shared types and validation across apps  |
| Web (site + customer app + admin) | **Next.js 14+ (App Router), Tailwind, shadcn/ui**                                                | SEO for site, one codebase for web apps  |
| Mobile                            | **React Native with Expo (Expo Router)**                                                         | Shares TS types/logic with web           |
| Backend / DB                      | **Supabase** (Postgres, Auth, Storage, Realtime, Edge Functions)                                 | Fast to ship, RLS, realtime slot grid    |
| Payments                          | **Razorpay** (UPI, cards, netbanking) + manual cash/UPI-at-counter entry                         | India standard                           |
| Auth                              | Supabase **phone OTP** (SMS via MSG91 or Twilio); optional Google sign-in                        | OTP is expected in India                 |
| Notifications                     | WhatsApp Business Cloud API (or a BSP such as Gupshup) + SMS fallback + Expo push                | Reminders, confirmations                 |
| QR                                | `react-native-qrcode-svg` (render), `expo-camera` / `expo-barcode-scanner` (scan), signed tokens | See §9                                   |
| Validation                        | **Zod** (shared package)                                                                         | Single schema for client/server          |
| Data fetching                     | TanStack Query + Supabase client                                                                 | Caching and realtime                     |
| Testing                           | Vitest (unit), Playwright (web e2e), pgTAP or SQL tests (DB), Maestro (mobile smoke)             |                                          |
| CI/CD                             | GitHub Actions; Vercel (web); EAS Build/Submit (mobile); Supabase CLI migrations                 |                                          |
| Observability                     | Sentry (web, mobile, edge functions), Supabase logs, PostHog (optional analytics)                |                                          |

---

## 5. Repository Layout

```
/
├─ apps/
│  ├─ web/                  # Next.js: marketing site + customer web app + /admin
│  └─ mobile/               # Expo app: customer + staff-scan + coach modes
├─ packages/
│  ├─ shared/               # Zod schemas, types, constants, pricing/booking pure functions
│  ├─ ui/                   # (optional) shared design tokens
│  └─ config/               # eslint, tsconfig, tailwind presets
├─ supabase/
│  ├─ migrations/           # Timestamped SQL migrations (source of truth for schema)
│  ├─ functions/            # Edge Functions (payments, webhooks, qr, cron jobs)
│  ├─ seed.sql
│  └─ tests/                # DB tests (overlap, RLS, pricing)
├─ docs/                    # ADRs, API notes, runbooks
├─ .github/
│  ├─ workflows/
│  └─ copilot-instructions.md   # see §19
├─ CLAUDE.md                # see §19
└─ README.md
```

---

## 6. Core Domain Concepts

- **Venue**: single venue now; keep `venue_id` on key tables for later.
- **Sport**: badminton, swimming, table_tennis, snooker, air_hockey, cricket_turf, football_turf.
- **Resource**: a bookable unit (Court 1, Snooker Table 1, Turf A, Pool Lane/Session). Belongs to a sport.
- **Slot**: a time window on a resource. Default **60-minute** grid for badminton; configurable per sport (pool may use capacity-based sessions, see §8.6).
- **Booking**: a customer's reservation of one or more consecutive slots on a resource.
- **Plan / Membership**: a purchased entitlement that changes price, booking window and included hours.
- **Batch**: recurring, coach-led group session for kids that **blocks** resource time.
- **Blocks**: maintenance or batch blocks that remove availability from public booking.

All timestamps are `timestamptz`, stored in UTC, displayed in **Asia/Kolkata**. All money is **integer paise** (never floats).

---

## 7. Business Rules (authoritative)

### 7.1 Slots and pricing

- Operating hours configurable per sport/day. **Default 06:00-22:00** (owner to confirm; admin editable).
- Day-parts: **Peak = 17:00-20:00 (5-8 PM) every day**; everything else is off-peak. Defined in `pricing_rules`, never hard-coded.
- **Launch price: ₹300/hour per badminton court for both peak and off-peak** (flat). The peak/off-peak machinery is still built so prices can diverge later (e.g. off-peak ₹250) without code changes.
- Price is resolved by the most specific matching rule: resource → sport → default; then day-of-week; then time range.
- **No GST invoices to customers.** Issue a simple **receipt** (venue name, date, court, time, amount, payment mode). Keep a `price_includes_tax` flag and a tax-ready ledger so GST can be switched on later. Registration may become mandatory depending on turnover, so confirm with a CA.

### 7.2 Customer types

|                        | Pay-per-hour (non-member) | Member                 |
| ---------------------- | ------------------------- | ---------------------- |
| Advance booking window | **2 days**                | **7 days**             |
| Price                  | Standard rate             | Plan benefit (see 7.3) |
| Max bookings per day   | 2 hours                   | 3 hours (configurable) |
| Cancellation           | Free until 4h before      | Free until 4h before   |

All windows/limits live in `app_settings`, not in code.

### 7.3 Membership plans

- **Durations:** monthly, 3-month, 6-month, yearly (longer = bigger saving).
- **Benefit types** (a plan has exactly one `benefit_type`):
  1. `percent_discount` – e.g. 20% off all hourly rates
  2. `included_hours` – e.g. 12 off-peak hours/month, overage at member rate
  3. `unlimited_offpeak` – unlimited off-peak, peak at discount
- **No fixed time for members.** Members share the same slot grid and get priority (longer window) and a better price.
- **Recurring weekly slot add-on** (premium): auto-creates weekly bookings for the same court/time; skipped (with credit) on holidays/blocks.
- **Freeze/pause:** up to N days per plan (configurable); extends `end_date`.
- **Starting plan table (all editable in admin; tune after the first 4-6 weeks of real data):**

  | Plan    | Price   | Included court-hours | Effective rate | Validity |
  | ------- | ------- | -------------------- | -------------- | -------- |
  | Monthly | ₹2,000  | 8                    | ₹250/hr        | 30 days  |
  | 3-month | ₹5,400  | 24                   | ₹225/hr        | 90 days  |
  | 6-month | ₹9,600  | 48                   | ₹200/hr        | 180 days |
  | Yearly  | ₹18,000 | 96                   | ~₹188/hr       | 365 days |

  All use `benefit_type = included_hours`. Extra hours beyond the included amount are charged at ₹270/hr (member rate). Included hours expire with the plan. Members also get the 7-day booking window.

- **Sports covered:** each plan lists the sports it covers (`membership_plans.sports`). The starting plans above cover **badminton only**.
- **Super membership (future scope, ships inactive):** `sports = null` means the plan covers every court/table sport (table tennis, snooker, air hockey, box turf, badminton) at a higher price. Placeholder: `super_monthly`, ₹3,500 / 30 days, 10 included hours shared across sports, extra hours ₹270/hr. Activate and set the real price in admin when other sports open. The admin can also untick sports (e.g. box turf, whose list rate is much higher) to make a narrower multi-sport plan.
  - Included hours are counted in minutes across all covered sports; the extra-hour rate is pro-rated for shorter slots (a 30-minute table tennis slot pays half) and never exceeds the standard slot price.
  - Pool sessions are priced per person and are never covered by any plan.
  - Only one plan can be active at a time; upgrading to Super starts after the current plan ends (no proration in v1).

- **Renewal:** manual renew + reminder 7/3/1 days before expiry. (Auto-debit is a later phase.)
- Plan changes mid-term: no proration in v1; new plan starts after current ends.

### 7.4 Booking lifecycle

`held` → `confirmed` → `checked_in` → `completed`
and `held → expired`, `confirmed → cancelled`, `confirmed → no_show`.

- **Hold:** selecting a slot creates a `held` booking with `hold_expires_at = now() + 5 min`. A cron/edge function expires stale holds. Payment success within the window confirms it.
- **Cancellation:** free if ≥ 4h before start (refund to **wallet credit**, or original method if admin approves). Within 4h: no refund (admin override allowed).
- **No-show:** staff mark after 15 min past start; penalty = forfeit payment; 3 no-shows in 30 days → temporary booking restriction (configurable).
- **Reschedule:** treated as cancel + rebook in v1 if ≥ 4h before; keeps price paid, difference settled.

### 7.5 Offers and coupons

- **FIRST10:** 10% off on the user's **first confirmed booking**, **one per verified phone number** (and per device fingerprint as a soft check). Max discount cap configurable (e.g. ₹100).
- Referral credit: referrer and friend both get wallet credit after the friend's first completed booking.
- Off-peak discount campaigns and "bring a friend" days via coupon rules.
- Coupon fields: code, type (percent/flat), value, max_discount, min_amount, valid_from/to, usage_limit_total, usage_limit_per_user, applicable sports, applicable user type (new/member/all), stackable (default false).
- Redemptions are recorded atomically with the booking confirmation (unique constraint prevents reuse).

### 7.6 Payments

- Online: Razorpay order created server-side; client pays; **webhook is the source of truth** for confirmation (never trust client callback alone).
- Offline: staff records **cash** or **UPI-at-counter** against a booking, with `received_by` and a receipt.
- **Cash handling: a single counter staff member.** Add a `cash_sessions` table (opened_by, opened_at, opening_float_paise, closed_at, counted_cash_paise, expected_cash_paise, variance_paise, note). Staff opens a session at shift start and closes it at shift end by entering the counted cash; the system computes the expected cash from `payments` (method = cash) and shows the variance. Admin sees a daily reconciliation report (cash vs UPI vs online) and any variance. Cash payments cannot be edited or deleted after the session closes (only reversed with an admin-approved adjustment entry).
- **Wallet:** refunds and referral credits. Wallet can pay for bookings. Wallet is a ledger (append-only `wallet_transactions`).
- Refunds via Razorpay API for admin-approved cases; otherwise wallet credit.
- Every payment has an idempotency key; webhooks are idempotent.

### 7.7 Academy (Phase 5)

- Evenings/weekends only. **Weekday 17:00-19:00: reserve 1 court for batches**; remaining courts stay open to rentals. **Weekend 07:00-10:00:** ideal kids' slots.
- A **Batch** = sport + age group + level + coach + weekly schedule + resource(s) + capacity + monthly fee.
- Batch schedule creates **blocks** that remove those resource-times from public booking (enforced by the same exclusion constraint).
- **Parent account** → many **children** (name, DOB, school, emergency contact, medical notes, photo optional).
- Fees: monthly/quarterly; sibling discount; school-code discounted rate; part-payment allowed; bulk invoice for school tie-ups.
- Consent/waiver signed at enrolment (stored with timestamp, version and signer).
- **Child-safety policy (v1, owner to have a lawyer review):**
  1. **Coach vetting:** ID proof, address proof, police verification certificate, two references, and a signed code of conduct before a coach is activated in the system (`coach_verifications` table with document status and expiry; admin must approve).
  2. **Open-sight rule:** no closed-door or one-to-one sessions with a child; sessions happen in the main hall in view of reception/parents. Private coaching only in the open court area.
  3. **No private contact:** coaches do not message children directly; all communication goes to the parent's number via the app/WhatsApp.
  4. **Photos/videos:** only with parent consent captured at enrolment; no personal-phone filming by coaches.
  5. **Pickup control:** child released only to an authorised guardian from `authorised_guardians`; coach confirms by checking the guardian's name/phone (OTP to the parent for unknown pickups).
  6. **Girls' batches:** a female coach or female attendant present.
  7. **First aid and incidents:** first-aid kit and trained staff on site; an `incident_log` for injuries/complaints, reviewed by admin; parent notified immediately.
  8. **Reporting:** staff trained on their obligations under the **POCSO Act, 2012** and a clear escalation path (owner → authorities).
  9. **Staff conduct:** all staff and coaches sign the code of conduct; violations lead to immediate deactivation.
- Child QR (permanent per enrolment) scanned by coach; parent gets WhatsApp "checked in at HH:MM".
- Authorised pickup list (guardian names + phone); coach marks pickup.
- Demo days / tournaments with schools are handled as **events** (Phase 6+).

### 7.8 Swimming pool (later)

- Capacity-based sessions (e.g. 45-min sessions, N swimmers each), not exclusive-resource slots. Separate `capacity` logic: session has `capacity`, bookings consume seats.
- Separate batches for kids/adults/women-only; lifeguard on duty field; health/consent declaration; per-session QR.

---

## 8. Database Design (Postgres / Supabase)

Migrations in `supabase/migrations`. Enable `btree_gist` and `pgcrypto`. Use `snake_case`. Every table has `id uuid pk default gen_random_uuid()`, `created_at`, `updated_at`. **RLS enabled on every table.**

### 8.1 Entity overview

```
profiles ─┬─< user_roles
          ├─< bookings >─ resources >─ sports
          ├─< memberships >─ membership_plans
          ├─< wallet_transactions
          ├─< children >─< enrolments >─ batches >─< batch_sessions
          └─< coupon_redemptions >─ coupons
bookings ─< payments ;  bookings ─< check_ins ;  resource_blocks → resources
```

### 8.2 Key tables (columns abbreviated)

```sql
-- people
profiles(id uuid pk references auth.users, full_name, phone unique, email, dob, avatar_url,
         referral_code unique, referred_by uuid, status, created_at)
user_roles(user_id, role text check (role in ('customer','staff','coach','admin')), primary key(user_id, role))

-- catalogue
sports(id, slug unique, name, slot_minutes default 60, is_active)
resources(id, sport_id, name, capacity int default 1, is_active, sort_order)
operating_hours(id, sport_id, day_of_week int, open_time, close_time)
pricing_rules(id, sport_id, resource_id null, day_of_week null, start_time, end_time,
              daypart text check (daypart in ('peak','offpeak')), price_paise int, valid_from, valid_to)
resource_blocks(id, resource_id, time_range tstzrange, reason text, source text check (source in ('maintenance','batch','event','holiday')), source_ref uuid)

-- bookings
bookings(id, user_id, resource_id, time_range tstzrange, status text, hold_expires_at,
         price_paise, discount_paise, final_paise, coupon_id, membership_id,
         booking_type text check (booking_type in ('online','walk_in','recurring','batch')),
         created_by uuid, cancelled_at, cancel_reason, qr_secret text)

-- THE double-booking guard (critical)
alter table bookings add constraint no_overlap
  exclude using gist (resource_id with =, time_range with &&)
  where (status in ('held','confirmed','checked_in','completed'));
-- same pattern on resource_blocks so blocks and bookings cannot overlap
-- (use a trigger or a unified `occupancy` view/table to enforce cross-table non-overlap)

check_ins(id, booking_id, scanned_by, scanned_at, method text check (method in ('qr','manual')))

-- money
payments(id, booking_id null, membership_id null, enrolment_id null, user_id, amount_paise,
         method text check (method in ('razorpay','cash','upi_counter','wallet')),
         status text check (status in ('created','paid','failed','refunded','partial_refund')),
         razorpay_order_id, razorpay_payment_id, idempotency_key unique, received_by)
wallet_transactions(id, user_id, amount_paise /* +credit / -debit */, reason, ref_type, ref_id, balance_after)

-- membership
membership_plans(id, name, duration_days, price_paise, benefit_type, benefit_config jsonb,
                 sports uuid[], max_freeze_days, is_active)
memberships(id, user_id, plan_id, start_date, end_date, status, frozen_days_used, paid_payment_id)

-- offers
coupons(id, code unique, type, value, max_discount_paise, min_amount_paise, valid_from, valid_to,
        usage_limit_total, usage_limit_per_user, audience text, sports uuid[], stackable bool)
coupon_redemptions(id, coupon_id, user_id, booking_id, unique(coupon_id, user_id, booking_id))

-- academy (Phase 5)
children(id, parent_id, full_name, dob, school, emergency_contact, medical_notes, photo_url)
batches(id, sport_id, name, age_min, age_max, level, coach_id, capacity, monthly_fee_paise, is_active)
batch_schedule(id, batch_id, resource_id, day_of_week, start_time, end_time, valid_from, valid_to)
enrolments(id, batch_id, child_id, status, start_date, end_date, school_code, consent_version, consent_signed_at)
attendance(id, enrolment_id, session_date, status, marked_by, marked_at, note, picked_up_by)
schools(id, name, code unique, discount_percent, contact)
authorised_guardians(id, child_id, name, phone, relation)

-- cash and safety
cash_sessions(id, opened_by, opened_at, opening_float_paise, closed_at, counted_cash_paise,
              expected_cash_paise, variance_paise, note)
coach_verifications(id, coach_id, id_proof_url, address_proof_url, police_verification_url,
                    references jsonb, status, approved_by, expires_at)
incident_log(id, enrolment_id null, booking_id null, description, severity, reported_by, parent_notified_at)

-- ops
app_settings(key pk, value jsonb)          -- windows, cancellation hours, limits
notifications(id, user_id, channel, template, payload, status, sent_at)
audit_log(id, actor_id, action, entity, entity_id, diff jsonb, at)
```

### 8.3 Availability

Availability for a resource/day = operating hours **minus** (bookings ∪ resource_blocks). Expose via an RPC `get_availability(sport_id, date)` returning each resource's slots with `status` (`free|held|booked|blocked`) and `price_paise` for the **calling user** (member-aware).

### 8.4 RLS principles

- `customer`: read/write own rows only; read public catalogue.
- `staff`: read all bookings; insert walk-in bookings/payments; update check-ins/no-shows. No pricing edits.
- `coach`: read/write attendance only for own batches.
- `admin`: full access (via role check function `has_role(auth.uid(), 'admin')`).
- Sensitive writes (confirm booking, apply coupon, wallet debit) go through **SECURITY DEFINER functions / Edge Functions**, not direct table writes from the client.
- Children's data visible only to the parent, assigned coach and admin.

### 8.5 Required DB tests

- Two concurrent inserts for the same court/time → exactly one succeeds.
- Customer cannot read another customer's booking/child.
- Coupon cannot be redeemed twice by the same user.
- Hold expiry frees the slot.
- Batch block prevents public booking in that window.

### 8.6 Capacity-based sessions (pool)

Table `sessions(id, resource_id, time_range, capacity)` and `session_bookings(session_id, user_id, seats)` with a check that `sum(seats) <= capacity` enforced by a transactional function (row lock on `sessions`).

---

## 9. QR Check-in Design

**Goal:** authenticate arrival without face recognition.

- On booking confirmation, server generates a **signed token**:
  `payload = { bid, uid, rid, nbf: start-15min, exp: start+15min, v:1 }` signed with HMAC-SHA256 (server secret in Edge Function env) → `base64url(payload).base64url(sig)`.
- The app renders this as a QR. A short **6-digit manual code** is also stored (`qr_secret`) for fallback.
- **Staff mode** (mobile): scans QR → calls `POST /checkin/verify` → server verifies signature, time window, booking status, not already checked in → marks `checked_in`, returns customer name/court/time (green) or reason for rejection (red).
- **Members:** a permanent membership QR (rotating token every 60s to prevent screenshots) used for membership verification; still requires a booking for court time.
- **Academy:** per-child QR scanned by coach; triggers parent WhatsApp notification.
- Offline fallback: staff can search by phone or booking ID and check in manually (logged as `method='manual'`).
- Every scan is logged in `check_ins` with scanner and timestamp.

---

## 10. API Surface (Edge Functions / RPC)

REST-style names; implement as Supabase Edge Functions (Deno, TypeScript) or Postgres RPC where noted. All validate input with Zod and return typed errors.

| Endpoint                                           | Purpose                                                    |
| -------------------------------------------------- | ---------------------------------------------------------- |
| `rpc get_availability(sport, date)`                | Grid with prices for caller                                |
| `POST /booking/hold`                               | Create 5-min hold (checks window, limits, overlap)         |
| `POST /booking/price-quote`                        | Price after membership + coupon preview                    |
| `POST /payment/create-order`                       | Razorpay order for a held booking/plan                     |
| `POST /payment/webhook`                            | Razorpay webhook → confirm booking/membership (idempotent) |
| `POST /booking/cancel`                             | Apply cancellation rules, refund to wallet                 |
| `POST /booking/walk-in`                            | Staff creates booking + records cash/UPI                   |
| `POST /checkin/verify`                             | QR/manual check-in (staff)                                 |
| `POST /booking/mark-no-show`                       | Staff/admin                                                |
| `POST /membership/purchase` · `/freeze` · `/renew` | Membership lifecycle                                       |
| `POST /coupon/validate`                            | Eligibility check                                          |
| `POST /academy/enrol` · `/attendance`              | Phase 5                                                    |
| `cron expire-holds` (every minute)                 | Expire stale holds                                         |
| `cron membership-reminders` (daily)                | 7/3/1-day expiry reminders                                 |
| `cron booking-reminders` (every 15 min)            | 2h-before WhatsApp reminder                                |
| `cron generate-recurring` (daily)                  | Create next week's recurring bookings                      |
| `GET /admin/reports/*`                             | Revenue, utilisation, no-shows, member counts              |

---

## 11. Screens

### 11.1 Customer (web and mobile)

1. **Onboarding / Login** – phone → OTP → name (first time)
2. **Home** – sport chips, date strip, offers banner, "Book now"
3. **Slot picker** – grid: courts × time; colours: free (green), held/booked (grey), blocked (hatched), peak badge; price on each slot; realtime updates
4. **Checkout** – selected slot(s), price breakdown (base, member discount, coupon, wallet), pay (UPI/card/wallet), 5-min hold countdown
5. **Confirmation** – booking card + **QR** + add to calendar + directions
6. **My Bookings** – upcoming/past, cancel, show QR
7. **Membership** – plans comparison, buy, status, freeze, renew
8. **Wallet and offers** – balance, history, referral code, coupons
9. **Profile** – details, notification prefs
10. **Academy** (Phase 5) – batches, enrol child, attendance history, fee payments, pickup list

### 11.2 Staff mode (mobile)

Today's schedule by court, **Scan QR** (offline queue), manual search, walk-in/phone-call booking + cash/UPI entry, mark no-show, **open/close cash session** with counted-cash entry.

### 11.3 Coach mode (mobile)

My batches → roster → mark attendance → progress note.

### 11.4 Admin (web)

Dashboard (today's revenue, utilisation %, upcoming) · Live court calendar (drag to block/move) · Bookings · Customers · Memberships and plans · Pricing rules · Coupons/referrals · Resources/sports/hours · Blocks (maintenance) · Academy (batches, enrolments, schools, fees) · Reports (CSV export) · Settings (windows, cancellation, limits) · Staff and roles · Audit log.

### 11.5 Marketing site

Home, Sports, Pricing and memberships, Academy, Gallery, Location/contact (Google Maps, WhatsApp button), Terms, Privacy, Refund policy.

### 11.6 UX rules

Mobile-first; one-thumb booking in ≤ 4 taps from home to payment; skeleton loaders; **Hindi + English from day one** (language toggle, default Hindi on mobile for first-time users, all strings in i18n files); WCAG-AA contrast.

---

## 12. Notifications (templates)

Booking confirmed · Payment failed · Reminder (2h before) · Cancelled/refund issued · No-show recorded · Membership purchased · Membership expiring (7/3/1d) · Membership frozen/unfrozen · Referral reward · Academy: child checked in / absent / fee due / pickup. WhatsApp templates must be pre-approved by Meta; keep a `notification_templates` list in `docs/`.

---

## 13. Security and Privacy

- RLS on all tables; no service-role key in any client.
- Razorpay webhook signature verification; idempotency keys.
- Rate-limit OTP and booking-hold endpoints.
- PII minimisation; children's data restricted and access-logged.
- Follow India's **DPDP Act** principles: consent at signup, purpose limitation, deletion on request, privacy policy.
- Secrets only in environment variables / Supabase secrets; never in git.
- Admin actions written to `audit_log`.
- Backups: Supabase PITR enabled on paid plan before launch.

---

## 14. Environment Variables

```
# apps/web (.env.local)
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
NEXT_PUBLIC_RAZORPAY_KEY_ID=
NEXT_PUBLIC_APP_URL=
NEXT_PUBLIC_SENTRY_DSN=              # optional: browser errors
SENTRY_DSN=                          # optional: server errors (instrumentation.ts)

# apps/mobile (.env)
EXPO_PUBLIC_SUPABASE_URL=
EXPO_PUBLIC_SUPABASE_ANON_KEY=
EXPO_PUBLIC_RAZORPAY_KEY_ID=
EXPO_PUBLIC_SENTRY_DSN=              # optional: app crashes

# supabase secrets (Edge Functions only)
SUPABASE_SERVICE_ROLE_KEY=
RAZORPAY_KEY_ID=
RAZORPAY_KEY_SECRET=
RAZORPAY_WEBHOOK_SECRET=
QR_SIGNING_SECRET=
WHATSAPP_TOKEN=
WHATSAPP_PHONE_NUMBER_ID=
SMS_PROVIDER_KEY=
SENTRY_DSN=
```

---

## 15. Local Development

```bash
pnpm install
supabase start                       # local Postgres/Auth/Studio
supabase db reset                    # runs migrations + seed.sql
pnpm --filter web dev                # http://localhost:3000
pnpm --filter mobile start           # Expo
supabase functions serve             # edge functions locally
pnpm test                            # unit tests
supabase test db                     # DB tests
```

Seed data: 1 venue (Sports Arena), badminton + 4 courts, hours 06:00-22:00, peak 17:00-20:00 and off-peak rules both at ₹300, 3 membership plans, coupon `FIRST10`, 1 admin, 1 staff, 2 customers.

---

## 16. Phased Delivery Plan

Each phase must end in a **working, deployed, tested** increment.

| Phase                      | Scope                                                                                                     | Exit criteria                                           |
| -------------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| **0 – Foundation**         | Monorepo, CI, Supabase project, auth (OTP), roles, design tokens                                          | Login works on web + mobile                             |
| **1 – Data + Admin core**  | Schema, RLS, seed, admin CRUD for sports/courts/hours/pricing, live calendar (read)                       | Admin can configure venue; DB tests green               |
| **2 – Booking + Payments** | Availability RPC, slot picker, hold, Razorpay, webhook, cancellation, wallet, FIRST10, walk-in cash entry | End-to-end paid booking; concurrent-booking test passes |
| **3 – QR + Staff mode**    | Signed QR, staff scanner, manual fallback, no-show, reminders                                             | Full on-site flow works                                 |
| **4 – Memberships**        | Plans, purchase, benefits in pricing, extended window, freeze, renewal reminders, recurring slots         | Member pricing correct in tests                         |
| **5 – Academy**            | Parent/child, batches, blocks, enrolment, fees, attendance, coach mode, school codes                      | Batch blocks hourly bookings                            |
| **6 – More sports**        | Table tennis, snooker, air hockey, turf; pool sessions (capacity model)                                   | Each sport bookable                                     |
| **7 – Hardening + Launch** | Load test, security review, Sentry, backups, store listings, T&C/privacy, soft launch                     | Go-live checklist (§18) complete                        |

Launch plan: soft-launch badminton with friends/neighbourhood → fix → public launch with FIRST10.

---

## 17. Acceptance Criteria Highlights

- No two active bookings overlap on one resource (DB-enforced).
- A held slot is invisible to others and auto-releases after 5 minutes.
- Payment confirmed only via verified webhook; duplicate webhooks do not double-confirm.
- Member sees 7-day window; non-member sees 2-day window.
- FIRST10 applies once per phone number and only on first confirmed booking.
- Cancel ≥ 4h before → wallet credit; < 4h → no refund unless admin overrides.
- QR works only inside its time window and only once.
- Staff can complete a cash walk-in booking in under 30 seconds.
- Admin dashboard figures reconcile with the payments table.
- All monetary maths uses integer paise with unit tests for rounding.

---

## 18. Go-Live Checklist

- [ ] Razorpay live keys + webhook configured and tested
- [ ] WhatsApp templates approved; SMS sender ID registered (DLT for India); domain and WhatsApp Business number already available
- [ ] Supabase PITR backups on; restore tested once
- [ ] Sentry alerts to owner's phone/email
- [ ] Terms, Privacy, Refund/Cancellation policy published
- [ ] Receipt format finalised; GST position confirmed with CA
- [ ] Hindi translations reviewed by a native speaker
- [ ] ₹300/hr price validated against local competitors
- [ ] Waiver text reviewed (academy) by a lawyer
- [ ] Play Store / App Store listings, screenshots, privacy forms
- [ ] Staff trained on scan, walk-in, no-show flows
- [ ] Load test: 200 concurrent users on slot grid, 20 concurrent holds on one court

---

## 19. Working With Claude and Copilot

### `CLAUDE.md` (repo root) – paste this

```
Project: see README.md (authoritative). Stack: TypeScript, Next.js, Expo, Supabase, Razorpay.
Rules:
- Money = integer paise. Time = timestamptz, display Asia/Kolkata.
- Never bypass RLS from clients. Sensitive writes via Edge Functions/SECURITY DEFINER RPCs.
- Business rules live in packages/shared (pure functions) AND are enforced in the DB.
- Every migration is a new file in supabase/migrations; never edit applied migrations.
- Write tests with every feature. Run lint + typecheck + tests before saying "done".
- Work in small PR-sized steps; explain assumptions; ask before changing the stack or schema meaningfully.
```

### `.github/copilot-instructions.md` – paste this

```
Follow README.md. TypeScript strict. Zod for validation. Use TanStack Query for data fetching.
Use shadcn/ui + Tailwind on web, Expo Router on mobile. Never hard-code prices, windows or limits;
read from app_settings/pricing_rules. Use integer paise. Add unit tests next to code.
Do not use service-role keys in client code. Keep functions small and named by intent.
```

### Suggested division of labour

- **Claude:** architecture, schema/migrations, RLS, Edge Functions, pricing/booking logic, tests, code review, documentation.
- **Copilot:** in-editor completion, UI components, boilerplate, refactors, test scaffolds.
- **Owner:** review every migration and payment/auth change; run on a real device; keep secrets safe.

---

## 20. Decisions Log and Remaining Questions

**Decided**

- Venue name (working): **Sports Arena** (check local name conflicts/trademark before printing signage; a distinctive suffix may help).
- Logo and brand: see `/brand` (simple icon and wordmark; navy `#0B1F3A`, lime `#B6F23A`, white).
- Launch price ₹300/hr flat; peak window 5-8 PM; default hours 06:00-22:00.
- Cash: one counter staff; shift-based cash reconciliation.
- No GST invoices to customers for now (simple receipts); revisit with a CA.
- Domain and WhatsApp business number: ready.
- Child-safety policy: drafted in §7.7, to be reviewed by a lawyer.

**Still open (non-blocking)**

1. Confirm ₹300/hr against 3-4 competing courts in Chhindwara before launch (see §21).
2. Final opening hours and holiday calendar.
3. Whether to offer a student discount and a morning (6-9 AM) discounted rate.
4. Academy fee levels (decide after a local survey of coaching fees).

---

## 21. Tier-2/3 City Design Considerations (Chhindwara)

Design and operate for the real conditions of a developing city:

- **Language:** Hindi + English everywhere (app, WhatsApp templates, signage, receipts). Keep copy short and simple.
- **Devices and network:** Most users are on mid/low-end Android phones and variable 4G. Keep the app light, support low-end devices, cache the slot grid, show skeletons, and degrade gracefully offline. Build the customer web app as an installable **PWA** so people can book without installing from the Play Store.
- **Staff offline resilience:** the staff scanner must work with spotty internet: queue scans locally and sync, plus manual fallback by phone number/booking ID. Provide a web version of the staff screens as a backup.
- **Payments:** UPI is the primary online method. Cash and UPI-at-counter must remain first-class. Offer pay-at-counter for hold-to-visit bookings only with a small deposit or limited by trust (new users must prepay) to prevent no-shows.
- **Channels:** WhatsApp is the main communication channel; use it for confirmations, reminders and offers. Share booking links by WhatsApp. Keep SMS as a fallback for OTP.
- **Price sensitivity:** ₹300/hr is shared among 2-4 players (about ₹75-150 each). Keep a visible "split with friends" prompt, student and early-morning offers, and test pricing in the first month. Track fill-rate by hour in the admin dashboard to adjust.
- **Local trust and marketing:** local-language Instagram/YouTube reels, WhatsApp communities, local schools/colleges and sports clubs, referral credits, a launch tournament. Staff should be able to book on behalf of walk-in and phone-call customers (many will call first).
- **Operations:** power cuts (UPS/inverter for lights, router and counter PC), summer heat (ventilation/fans; schedule outdoor turf in the evening), exam seasons (offer reduced academy fees or break-pauses), festival calendar (block/adjust days).
- **Cost realism:** land and construction costs in Chhindwara differ from metro/Pune figures. Get local quotes before budgeting; do not reuse metro estimates.
