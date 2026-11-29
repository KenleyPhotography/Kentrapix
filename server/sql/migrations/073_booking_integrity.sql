ALTER TABLE portfolio_requests ADD COLUMN IF NOT EXISTS duration_min INTEGER NOT NULL DEFAULT 120;
UPDATE portfolio_requests r SET duration_min = b.duration_min FROM booking_settings b WHERE b.staff_id = r.staff_id;

-- Both reservation paths serialize on the same photographer before checking overlaps.
CREATE OR REPLACE FUNCTION protect_kentrapix_booking() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE booking_day DATE; start_min INTEGER; finish_min INTEGER; duration INTEGER;
BEGIN
  IF TG_TABLE_NAME = 'bookings' THEN
    IF NEW.status NOT IN ('pending','confirmed','proposed') THEN RETURN NEW; END IF;
    booking_day := NEW.day; duration := NEW.duration_min;
    start_min := split_part(NEW.start_time, ':', 1)::int * 60 + split_part(NEW.start_time, ':', 2)::int;
  ELSE
    IF NEW.status <> 'accepted' OR COALESCE(NEW.wished_date, '') !~ '^\d{4}-\d{2}-\d{2}$' THEN RETURN NEW; END IF;
    booking_day := NEW.wished_date::date;
    IF TG_OP = 'INSERT' OR OLD.status <> 'accepted' OR OLD.wished_time IS DISTINCT FROM NEW.wished_time OR OLD.wished_date IS DISTINCT FROM NEW.wished_date THEN
      SELECT COALESCE(duration_min, 120) INTO duration FROM booking_settings WHERE staff_id = NEW.staff_id;
      NEW.duration_min := COALESCE(duration, 120);
    END IF;
    duration := NEW.duration_min;
    start_min := CASE WHEN COALESCE(NEW.wished_time, '') = '' THEN 0 ELSE split_part(NEW.wished_time, ':', 1)::int * 60 + split_part(NEW.wished_time, ':', 2)::int END;
    IF COALESCE(NEW.wished_time, '') = '' THEN duration := 1440; END IF;
  END IF;
  finish_min := start_min + duration;
  PERFORM pg_advisory_xact_lock(hashtext(NEW.staff_id), hashtext(booking_day::text));
  IF EXISTS (SELECT 1 FROM booking_blocked_days WHERE staff_id = NEW.staff_id AND day = booking_day)
    OR EXISTS (SELECT 1 FROM bookings b WHERE b.staff_id = NEW.staff_id AND b.day = booking_day
      AND b.status IN ('pending','confirmed','proposed') AND (TG_TABLE_NAME <> 'bookings' OR b.id::text <> NEW.id::text)
      AND split_part(b.start_time, ':', 1)::int * 60 + split_part(b.start_time, ':', 2)::int < finish_min
      AND split_part(b.start_time, ':', 1)::int * 60 + split_part(b.start_time, ':', 2)::int + b.duration_min > start_min)
    OR EXISTS (SELECT 1 FROM portfolio_requests r WHERE r.staff_id = NEW.staff_id AND r.wished_date = booking_day::text
      AND r.status = 'accepted' AND (TG_TABLE_NAME <> 'portfolio_requests' OR r.id::text <> NEW.id::text)
      AND (COALESCE(r.wished_time, '') = '' OR
        (split_part(r.wished_time, ':', 1)::int * 60 + split_part(r.wished_time, ':', 2)::int < finish_min
        AND split_part(r.wished_time, ':', 1)::int * 60 + split_part(r.wished_time, ':', 2)::int + r.duration_min > start_min))) THEN
    RAISE EXCEPTION 'Ce creneau est deja pris ou bloque.' USING ERRCODE = '23P01';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER protect_bookings BEFORE INSERT OR UPDATE OF staff_id, day, start_time, duration_min, status ON bookings
  FOR EACH ROW EXECUTE FUNCTION protect_kentrapix_booking();
CREATE TRIGGER protect_public_bookings BEFORE INSERT OR UPDATE OF staff_id, wished_date, wished_time, status ON portfolio_requests
  FOR EACH ROW EXECUTE FUNCTION protect_kentrapix_booking();
