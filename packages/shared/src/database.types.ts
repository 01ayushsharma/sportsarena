// Mirrors supabase/migrations. Regenerate with `pnpm db:types` once the local stack is running.
import type { AttendanceStatus, BatchLevel, Gender, RosterRow } from './academy';
import type {
  AvailabilitySlot,
  BookingStatus,
  CheckInOutcome,
  CheckInResult,
  CounterBooking,
} from './booking';
import type { BookingMode, SessionAudience, SessionSlot } from './catalogue';
import type { BenefitType } from './membership';
import type { NotificationTemplate } from './notifications';
import type { CustomerRow, DailyReportRow } from './reports';

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

/** Insert type: `Required` keys must be given; every other column has a default or is nullable. */
type Table<Row, Required extends keyof Row = never> = {
  Row: Row;
  Insert: Pick<Row, Required> & Partial<Omit<Row, Required>>;
  Update: Partial<Row>;
  Relationships: [];
};

type Timestamps = { created_at: string; updated_at: string };

export type Database = {
  public: {
    Tables: {
      profiles: Table<
        {
          id: string;
          full_name: string | null;
          phone: string | null;
          email: string | null;
          dob: string | null;
          avatar_url: string | null;
          referral_code: string;
          referred_by: string | null;
          status: string;
          locale: 'hi' | 'en';
          restricted_until: string | null;
        } & Timestamps,
        'id' | 'referral_code'
      >;
      user_roles: Table<
        { user_id: string; role: string; granted_by: string | null; created_at: string },
        'user_id' | 'role'
      >;
      venues: Table<
        {
          id: string;
          name: string;
          timezone: string;
          address_en: string | null;
          address_hi: string | null;
          phone: string | null;
          whatsapp: string | null;
          email: string | null;
          maps_url: string | null;
        } & Timestamps,
        'name'
      >;
      sports: Table<
        {
          id: string;
          venue_id: string;
          slug: string;
          name_en: string;
          name_hi: string;
          slot_minutes: number;
          is_active: boolean;
          sort_order: number;
          booking_mode: BookingMode;
        } & Timestamps,
        'venue_id' | 'slug' | 'name_en' | 'name_hi'
      >;
      resources: Table<
        {
          id: string;
          sport_id: string;
          name_en: string;
          name_hi: string;
          capacity: number;
          is_active: boolean;
          sort_order: number;
        } & Timestamps,
        'sport_id' | 'name_en' | 'name_hi'
      >;
      operating_hours: Table<
        {
          id: string;
          sport_id: string;
          day_of_week: number;
          open_time: string;
          close_time: string;
        } & Timestamps,
        'sport_id' | 'day_of_week' | 'open_time' | 'close_time'
      >;
      pricing_rules: Table<
        {
          id: string;
          sport_id: string | null;
          resource_id: string | null;
          day_of_week: number | null;
          start_time: string;
          end_time: string;
          daypart: 'peak' | 'offpeak';
          price_paise: number;
          valid_from: string | null;
          valid_to: string | null;
          is_active: boolean;
        } & Timestamps,
        'start_time' | 'end_time' | 'daypart' | 'price_paise'
      >;
      resource_blocks: Table<
        {
          id: string;
          resource_id: string;
          time_range: string;
          reason: string | null;
          source: 'maintenance' | 'batch' | 'event' | 'holiday';
          source_ref: string | null;
          created_by: string | null;
        } & Timestamps,
        'resource_id' | 'time_range'
      >;
      app_settings: Table<
        { key: string; value: Json; updated_by: string | null } & Timestamps,
        'key' | 'value'
      >;
      audit_log: Table<
        {
          id: string;
          actor_id: string | null;
          action: 'insert' | 'update' | 'delete';
          entity: string;
          entity_id: string | null;
          diff: Json | null;
          at: string;
        },
        'action' | 'entity'
      >;
      coupons: Table<
        {
          id: string;
          code: string;
          type: 'percent' | 'flat';
          value: number;
          max_discount_paise: number | null;
          min_amount_paise: number;
          valid_from: string | null;
          valid_to: string | null;
          usage_limit_total: number | null;
          usage_limit_per_user: number | null;
          audience: 'new' | 'member' | 'all';
          sports: string[] | null;
          stackable: boolean;
          is_active: boolean;
        } & Timestamps,
        'code' | 'type' | 'value'
      >;
      bookings: Table<
        {
          id: string;
          user_id: string | null;
          customer_name: string | null;
          customer_phone: string | null;
          resource_id: string;
          time_range: string;
          status: BookingStatus;
          hold_expires_at: string | null;
          price_paise: number;
          discount_paise: number;
          final_paise: number;
          coupon_id: string | null;
          membership_id: string | null;
          booking_type: 'online' | 'walk_in' | 'recurring' | 'batch';
          created_by: string | null;
          cancelled_at: string | null;
          cancel_reason: string | null;
          qr_secret: string | null;
          list_price_paise: number | null;
          member_covered_minutes: number;
          session_id: string | null;
          seats: number;
          declaration_at: string | null;
        } & Timestamps,
        'resource_id' | 'time_range' | 'price_paise'
      >;
      coupon_redemptions: Table<
        {
          id: string;
          coupon_id: string;
          user_id: string | null;
          phone: string | null;
          booking_id: string;
          discount_paise: number;
          created_at: string;
        },
        'coupon_id' | 'booking_id' | 'discount_paise'
      >;
      cash_sessions: Table<
        {
          id: string;
          opened_by: string;
          opened_at: string;
          opening_float_paise: number;
          closed_at: string | null;
          counted_cash_paise: number | null;
          expected_cash_paise: number | null;
          variance_paise: number | null;
          note: string | null;
        } & Timestamps,
        'opened_by' | 'opening_float_paise'
      >;
      payments: Table<
        {
          id: string;
          booking_id: string | null;
          membership_id: string | null;
          enrolment_id: string | null;
          user_id: string | null;
          amount_paise: number;
          method: 'razorpay' | 'cash' | 'upi_counter' | 'wallet';
          status: 'created' | 'paid' | 'failed' | 'refunded' | 'partial_refund';
          razorpay_order_id: string | null;
          razorpay_payment_id: string | null;
          idempotency_key: string;
          received_by: string | null;
          cash_session_id: string | null;
          refunded_paise: number;
          fee_invoice_id: string | null;
        } & Timestamps,
        'amount_paise' | 'method' | 'idempotency_key'
      >;
      wallet_transactions: Table<
        {
          id: string;
          user_id: string;
          amount_paise: number;
          reason:
            'refund' | 'conflict_refund' | 'referral' | 'booking_payment' | 'admin_adjustment';
          ref_type: string | null;
          ref_id: string | null;
          balance_after: number;
          created_by: string | null;
          created_at: string;
        },
        'user_id' | 'amount_paise' | 'reason' | 'balance_after'
      >;
      slot_events: Table<
        { resource_id: string; day: string; changed_at: string },
        'resource_id' | 'day'
      >;
      check_ins: Table<
        {
          id: string;
          booking_id: string | null;
          scanned_by: string | null;
          scanned_at: string;
          method: 'qr' | 'manual';
          result: CheckInResult;
          created_at: string;
        },
        'method' | 'result'
      >;
      notifications: Table<
        {
          id: string;
          user_id: string | null;
          booking_id: string | null;
          phone: string;
          channel: 'whatsapp' | 'sms' | 'push';
          template: NotificationTemplate;
          locale: 'hi' | 'en';
          payload: Json;
          status: 'queued' | 'sending' | 'sent' | 'failed' | 'skipped';
          attempts: number;
          last_error: string | null;
          sent_at: string | null;
          membership_id: string | null;
          dedupe_key: string | null;
        } & Timestamps,
        'phone' | 'template' | 'locale'
      >;
      membership_plans: Table<
        {
          id: string;
          code: string;
          name_en: string;
          name_hi: string;
          duration_days: number;
          price_paise: number;
          benefit_type: BenefitType;
          benefit_config: Json;
          sports: string[] | null;
          max_freeze_days: number;
          allows_recurring: boolean;
          is_active: boolean;
          sort_order: number;
        } & Timestamps,
        'code' | 'name_en' | 'name_hi' | 'duration_days' | 'price_paise' | 'benefit_type'
      >;
      memberships: Table<
        {
          id: string;
          user_id: string;
          plan_id: string;
          status: 'pending' | 'active' | 'expired' | 'cancelled';
          start_date: string | null;
          end_date: string | null;
          price_paise: number;
          frozen_days_used: number;
          freeze_from: string | null;
          freeze_until: string | null;
          paid_payment_id: string | null;
          created_by: string | null;
        } & Timestamps,
        'user_id' | 'plan_id' | 'price_paise'
      >;
      recurring_slots: Table<
        {
          id: string;
          user_id: string;
          membership_id: string;
          resource_id: string;
          day_of_week: number;
          start_time: string;
          end_time: string;
          is_active: boolean;
        } & Timestamps,
        'user_id' | 'membership_id' | 'resource_id' | 'day_of_week' | 'start_time' | 'end_time'
      >;
      recurring_occurrences: Table<
        {
          recurring_slot_id: string;
          occurrence_date: string;
          booking_id: string | null;
          status: 'booked' | 'skipped';
          reason: 'unavailable' | 'insufficient_wallet' | 'no_price' | null;
          created_at: string;
        },
        'recurring_slot_id' | 'occurrence_date' | 'status'
      >;
      children: Table<
        {
          id: string;
          parent_id: string;
          full_name: string;
          dob: string;
          gender: Gender | null;
          school: string | null;
          emergency_contact: string;
          medical_notes: string | null;
          photo_url: string | null;
        } & Timestamps,
        'full_name' | 'dob' | 'emergency_contact'
      >;
      authorised_guardians: Table<
        {
          id: string;
          child_id: string;
          name: string;
          phone: string;
          relation: string;
          created_at: string;
        },
        'child_id' | 'name' | 'phone' | 'relation'
      >;
      schools: Table<
        {
          id: string;
          name: string;
          code: string;
          discount_percent: number;
          contact: string | null;
          is_active: boolean;
        } & Timestamps,
        'name' | 'code'
      >;
      coach_verifications: Table<
        {
          id: string;
          coach_id: string;
          id_proof_url: string | null;
          address_proof_url: string | null;
          police_verification_url: string | null;
          references: Json;
          code_of_conduct_signed_at: string | null;
          status: 'pending' | 'approved' | 'rejected';
          approved_by: string | null;
          approved_at: string | null;
          expires_at: string | null;
          notes: string | null;
        } & Timestamps,
        'coach_id'
      >;
      batches: Table<
        {
          id: string;
          sport_id: string;
          name_en: string;
          name_hi: string;
          age_min: number;
          age_max: number;
          level: BatchLevel;
          coach_id: string | null;
          capacity: number;
          monthly_fee_paise: number;
          girls_only: boolean;
          female_staff_confirmed: boolean;
          is_active: boolean;
        } & Timestamps,
        | 'sport_id'
        | 'name_en'
        | 'name_hi'
        | 'age_min'
        | 'age_max'
        | 'capacity'
        | 'monthly_fee_paise'
      >;
      batch_schedule: Table<
        {
          id: string;
          batch_id: string;
          resource_id: string;
          day_of_week: number;
          start_time: string;
          end_time: string;
          valid_from: string;
          valid_to: string | null;
        } & Timestamps,
        'batch_id' | 'resource_id' | 'day_of_week' | 'start_time' | 'end_time'
      >;
      enrolments: Table<
        {
          id: string;
          batch_id: string;
          child_id: string;
          status: 'active' | 'paused' | 'cancelled' | 'completed';
          start_date: string;
          end_date: string | null;
          school_id: string | null;
          discount_percent: number;
          fee_paise: number;
          consent_version: string;
          consent_signed_at: string;
          consent_signed_by: string;
          photo_consent: boolean;
        } & Timestamps,
        never
      >;
      fee_invoices: Table<
        {
          id: string;
          enrolment_id: string;
          period_start: string;
          period_end: string;
          due_date: string;
          amount_paise: number;
          paid_paise: number;
          waived: boolean;
          status: 'due' | 'partial' | 'paid' | 'waived';
        } & Timestamps,
        never
      >;
      attendance: Table<
        {
          id: string;
          enrolment_id: string;
          session_date: string;
          status: AttendanceStatus;
          marked_by: string | null;
          marked_at: string;
          note: string | null;
          picked_up_by: string | null;
          picked_up_at: string | null;
          pickup_verified_by: string | null;
        } & Timestamps,
        never
      >;
      session_schedule: Table<
        {
          id: string;
          resource_id: string;
          day_of_week: number;
          start_time: string;
          end_time: string;
          capacity: number;
          audience: SessionAudience;
          lifeguard_name: string | null;
          valid_from: string;
          valid_to: string | null;
        } & Timestamps,
        'resource_id' | 'day_of_week' | 'start_time' | 'end_time' | 'capacity'
      >;
      sessions: Table<
        {
          id: string;
          resource_id: string;
          schedule_id: string | null;
          time_range: string;
          capacity: number;
          audience: SessionAudience;
          lifeguard_name: string | null;
          is_cancelled: boolean;
        } & Timestamps,
        'resource_id' | 'time_range' | 'capacity'
      >;
      incident_log: Table<
        {
          id: string;
          child_id: string | null;
          enrolment_id: string | null;
          booking_id: string | null;
          description: string;
          severity: 'low' | 'medium' | 'high';
          reported_by: string | null;
          parent_notified_at: string | null;
          reviewed_by: string | null;
          reviewed_at: string | null;
        } & Timestamps,
        never
      >;
      push_tokens: Table<
        {
          token: string;
          user_id: string;
          platform: 'android' | 'ios';
          created_at: string;
          last_seen_at: string;
        },
        'token' | 'user_id' | 'platform'
      >;
    };
    Views: { [_ in never]: never };
    Functions: {
      has_role: {
        Args: { _user_id: string; _role: string };
        Returns: boolean;
      };
      resolve_price: {
        Args: { _resource_id: string; _starts_at: string; _ends_at: string };
        Returns: { price_paise: number; daypart: 'peak' | 'offpeak'; rule_id: string }[];
      };
      setting_int: { Args: { _key: string }; Returns: number };
      get_availability: {
        Args: { _sport_id: string; _date: string };
        Returns: AvailabilitySlot[];
      };
      hold_booking: {
        Args: { _resource_id: string; _starts_at: string; _ends_at: string };
        Returns: { booking_id: string; price_paise: number; hold_expires_at: string }[];
      };
      apply_coupon: {
        Args: { _booking_id: string; _code: string | null };
        Returns: { price_paise: number; discount_paise: number; final_paise: number }[];
      };
      prepare_online_payment: {
        Args: { _booking_id: string };
        Returns: { payment_id: string; amount_paise: number; razorpay_order_id: string | null }[];
      };
      attach_razorpay_order: {
        Args: { _payment_id: string; _order_id: string };
        Returns: undefined;
      };
      confirm_razorpay_payment: {
        Args: { _order_id: string; _payment_id: string; _amount_paise: number };
        Returns: 'confirmed' | 'refunded_to_wallet' | 'duplicate';
      };
      pay_booking_with_wallet: {
        Args: { _booking_id: string };
        Returns: 'confirmed' | 'refunded_to_wallet';
      };
      cancel_booking: {
        Args: { _booking_id: string; _reason?: string | null; _override?: boolean };
        Returns: number;
      };
      wallet_balance: { Args: { _user_id?: string }; Returns: number };
      expire_stale_holds: { Args: Record<string, never>; Returns: number };
      open_cash_session: { Args: { _opening_float_paise: number }; Returns: string };
      close_cash_session: {
        Args: { _counted_cash_paise: number; _note?: string | null };
        Returns: {
          expected_cash_paise: number;
          counted_cash_paise: number;
          variance_paise: number;
        }[];
      };
      create_walk_in_booking: {
        Args: {
          _resource_id: string;
          _starts_at: string;
          _ends_at: string;
          _customer_name: string;
          _customer_phone: string | null;
          _method: 'cash' | 'upi_counter';
          _idempotency_key: string;
          _amount_paise?: number | null;
        };
        Returns: { booking_id: string; amount_paise: number; qr_secret: string }[];
      };
      issue_checkin_token: { Args: { _booking_id: string }; Returns: string };
      verify_checkin_token: {
        Args: { _token: string; _scanned_at?: string | null };
        Returns: CheckInOutcome[];
      };
      check_in_booking: {
        Args: { _booking_id: string; _scanned_at?: string | null };
        Returns: CheckInOutcome[];
      };
      find_checkin_bookings: {
        Args: { _query?: string; _date?: string | null };
        Returns: CounterBooking[];
      };
      mark_no_show: { Args: { _booking_id: string }; Returns: 'no_show' | 'restricted' };
      lift_restriction: { Args: { _user_id: string }; Returns: undefined };
      claim_notifications: {
        Args: { _limit?: number };
        Returns: Database['public']['Tables']['notifications']['Row'][];
      };
      finish_notification: {
        Args: { _id: string; _ok: boolean; _error?: string | null };
        Returns: undefined;
      };
      start_membership_purchase: { Args: { _plan_id: string }; Returns: string };
      prepare_membership_payment: {
        Args: { _membership_id: string };
        Returns: { payment_id: string; amount_paise: number; razorpay_order_id: string | null }[];
      };
      buy_membership_with_wallet: {
        Args: { _membership_id: string };
        Returns: 'confirmed' | 'duplicate';
      };
      sell_membership_at_counter: {
        Args: {
          _customer_phone: string;
          _plan_id: string;
          _method: 'cash' | 'upi_counter';
          _idempotency_key: string;
        };
        Returns: { membership_id: string; start_date: string; end_date: string }[];
      };
      freeze_membership: {
        Args: { _membership_id: string; _from: string; _days: number };
        Returns: string;
      };
      create_recurring_slot: {
        Args: {
          _resource_id: string;
          _day_of_week: number;
          _start_time: string;
          _end_time: string;
        };
        Returns: string;
      };
      cancel_recurring_slot: { Args: { _slot_id: string }; Returns: undefined };
      is_member: { Args: { _user_id: string }; Returns: boolean };
      enrol_child: {
        Args: {
          _batch_id: string;
          _child_id: string;
          _school_code: string | null;
          _consent_version: string;
          _photo_consent: boolean;
        };
        Returns: string;
      };
      cancel_enrolment: { Args: { _enrolment_id: string }; Returns: undefined };
      pay_fee_with_wallet: { Args: { _invoice_id: string; _amount: number }; Returns: string };
      prepare_fee_payment: {
        Args: { _invoice_id: string; _amount: number };
        Returns: { payment_id: string; amount_paise: number; razorpay_order_id: string | null }[];
      };
      record_fee_at_counter: {
        Args: {
          _invoice_id: string;
          _amount: number;
          _method: 'cash' | 'upi_counter';
          _idempotency_key: string;
        };
        Returns: string;
      };
      find_due_invoices: {
        Args: { _parent_phone: string };
        Returns: {
          invoice_id: string;
          child_name: string;
          batch_en: string;
          batch_hi: string;
          period_start: string;
          amount_paise: number;
          paid_paise: number;
          due_date: string;
        }[];
      };
      mark_attendance: {
        Args: {
          _enrolment_id: string;
          _session_date: string;
          _status: AttendanceStatus;
          _note?: string | null;
        };
        Returns: string;
      };
      issue_child_token: { Args: { _enrolment_id: string }; Returns: string };
      scan_child_token: {
        Args: { _token: string };
        Returns: {
          attendance_id: string;
          enrolment_id: string;
          child_name: string;
          batch_en: string;
          batch_hi: string;
        }[];
      };
      record_pickup: { Args: { _attendance_id: string; _guardian_id: string }; Returns: undefined };
      report_incident: {
        Args: { _enrolment_id: string; _description: string; _severity: 'low' | 'medium' | 'high' };
        Returns: string;
      };
      coach_roster: { Args: { _batch_id: string; _session_date: string }; Returns: RosterRow[] };
      get_session_availability: {
        Args: { _sport_id: string; _date: string };
        Returns: SessionSlot[];
      };
      hold_session_seats: {
        Args: { _session_id: string; _seats: number; _declaration: boolean };
        Returns: { booking_id: string; price_paise: number; hold_expires_at: string }[];
      };
      cancel_session: { Args: { _session_id: string }; Returns: number };
      admin_daily_report: { Args: { _from: string; _to: string }; Returns: DailyReportRow[] };
      admin_hourly_fill: {
        Args: { _from: string; _to: string };
        Returns: { hour: number; booked_minutes: number; open_minutes: number }[];
      };
      admin_find_customers: { Args: { _query?: string }; Returns: CustomerRow[] };
      admin_adjust_wallet: { Args: { _user_id: string; _amount_paise: number }; Returns: number };
      apply_referral_code: { Args: { _code: string }; Returns: undefined };
      register_push_token: { Args: { _token: string; _platform: string }; Returns: undefined };
      issue_member_pass: { Args: Record<string, never>; Returns: string };
      verify_member_pass: {
        Args: { _token: string };
        Returns: {
          valid: boolean;
          full_name: string | null;
          plan_en: string | null;
          plan_hi: string | null;
          end_date: string | null;
        }[];
      };
      request_account_deletion: { Args: Record<string, never>; Returns: undefined };
      sell_session_seats_at_counter: {
        Args: {
          _session_id: string;
          _seats: number;
          _customer_name: string;
          _customer_phone: string | null;
          _method: string;
          _idempotency_key: string;
          _amount_paise?: number | null;
        };
        Returns: { booking_id: string; amount_paise: number; qr_secret: string }[];
      };
      request_unknown_pickup: {
        Args: { _attendance_id: string; _person_name: string; _person_phone: string };
        Returns: string;
      };
      confirm_unknown_pickup: { Args: { _request_id: string; _code: string }; Returns: boolean };
      school_invoice: {
        Args: { _school_id: string; _month: string };
        Returns: {
          invoice_id: string;
          child_name: string;
          batch_en: string;
          batch_hi: string;
          amount_paise: number;
          paid_paise: number;
          status: 'due' | 'partial' | 'paid' | 'waived';
        }[];
      };
      record_school_payment: {
        Args: { _school_id: string; _month: string; _method: string; _idempotency_key: string };
        Returns: number;
      };
    };
    Enums: { [_ in never]: never };
    CompositeTypes: { [_ in never]: never };
  };
};
