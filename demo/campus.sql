-- A made-up student information system for demos, tests and the load test. Every name and number is generated.
-- Run it as a superuser in an empty database. It creates schema sis and a read-only login role, reporter.
DO $$ BEGIN PERFORM setseed(0.29); END $$;
CREATE SCHEMA sis;

CREATE TABLE sis.terms (code text PRIMARY KEY, starts_on date NOT NULL);
INSERT INTO sis.terms VALUES ('F23', '2023-08-28'), ('S24', '2024-01-16'), ('F24', '2024-08-26'), ('S25', '2025-01-14'), ('F25', '2025-08-25'), ('S26', '2026-01-13');

CREATE TABLE sis.students (
  id              int PRIMARY KEY,
  first_name      text NOT NULL,
  last_name       text NOT NULL,
  email           text NOT NULL,
  birth_date      date NOT NULL,
  cohort_year     int NOT NULL,
  college         text NOT NULL,
  major           text NOT NULL,
  first_gen       boolean NOT NULL,
  pell_eligible   boolean NOT NULL,
  residency       text NOT NULL,
  gpa             numeric(3,2) NOT NULL,
  credits_earned  int NOT NULL,
  status          text NOT NULL,
  retained_year2  boolean
);
WITH m(major, college, w) AS (
  VALUES ('Biology', 'Sciences', 9), ('Chemistry', 'Sciences', 4), ('Physics', 'Sciences', 2), ('Computer Science', 'Engineering', 10),
         ('Mechanical Engineering', 'Engineering', 6), ('Nursing', 'Health', 8), ('Psychology', 'Social Sciences', 9),
         ('Economics', 'Social Sciences', 5), ('History', 'Humanities', 3), ('English', 'Humanities', 3), ('Business', 'Business', 11),
         ('Accounting', 'Business', 4), ('Education', 'Education', 5), ('Art', 'Arts', 2), ('Music', 'Arts', 1), ('Undeclared', 'General Studies', 6)
), picks AS (SELECT major, college, generate_series(1, w) FROM m), arr AS (SELECT array_agg(major) AS ms, array_agg(college) AS cs FROM picks)
INSERT INTO sis.students
SELECT i,
  (ARRAY['Ava','Ben','Cleo','Dev','Esi','Finn','Gia','Hugo','Ivy','Jai','Kai','Lena','Milo','Nia','Omar','Pia','Remy','Sana','Theo','Uma'])[1 + floor(random() * 20)::int],
  (ARRAY['Abara','Brook','Castell','Dunmore','Ellery','Fennick','Garrow','Hollis','Iverson','Juno','Kestrel','Lorne'])[1 + floor(random() * 12)::int],
  'student' || i || '@example.edu',
  date '2000-01-01' + floor(random() * 2500)::int,
  2022 + (i % 4),
  arr.cs[k], arr.ms[k],
  random() < 0.32, random() < 0.38,
  (ARRAY['in-state','in-state','in-state','out-of-state','international'])[1 + floor(random() * 5)::int],
  round((1.6 + random() * 2.4)::numeric, 2),
  floor(random() * 120)::int,
  'enrolled', NULL
FROM generate_series(1, 12000) i, arr, LATERAL (SELECT 1 + floor(random() * array_length(arr.ms, 1))::int AS k WHERE i > 0) pick;
-- Retention depends on GPA and first-generation status, so reports have something to find.
UPDATE sis.students SET retained_year2 = random() < (0.55 + (gpa - 1.6) * 0.13 - CASE WHEN first_gen THEN 0.08 ELSE 0 END) WHERE cohort_year <= 2024;
UPDATE sis.students SET status = CASE WHEN retained_year2 = false THEN (ARRAY['withdrawn','stopped_out'])[1 + floor(random() * 2)::int]
  WHEN cohort_year = 2022 AND random() < 0.2 THEN 'graduated' ELSE 'enrolled' END;

CREATE TABLE sis.courses (id int PRIMARY KEY, code text NOT NULL UNIQUE, title text NOT NULL, department text NOT NULL, credits int NOT NULL);
INSERT INTO sis.courses
SELECT i, d.code || ' ' || (100 + i * 7 % 300), d.dept || ' ' || (ARRAY['Foundations','Methods','Seminar','Lab','Topics'])[1 + i % 5], d.dept, 3 + (i % 2)
FROM generate_series(1, 60) i
JOIN (VALUES (0,'BIO','Biology'),(1,'CHM','Chemistry'),(2,'CS','Computer Science'),(3,'MTH','Mathematics'),(4,'PSY','Psychology'),(5,'ENG','English'),
             (6,'HIS','History'),(7,'BUS','Business'),(8,'NUR','Nursing'),(9,'ECO','Economics')) d(n, code, dept) ON d.n = i % 10;

CREATE TABLE sis.enrollments (
  student_id   int NOT NULL REFERENCES sis.students(id),
  course_id    int NOT NULL REFERENCES sis.courses(id),
  term         text NOT NULL REFERENCES sis.terms(code),
  grade        text,
  withdrew     boolean NOT NULL,
  PRIMARY KEY (student_id, course_id, term)
);
INSERT INTO sis.enrollments
SELECT s.id, c, t.code, CASE WHEN w THEN 'W' ELSE (ARRAY['A','A','B','B','B','C','C','D','F'])[1 + floor(random() * 9)::int] END, w
FROM sis.students s
JOIN sis.terms t ON t.starts_on >= make_date(s.cohort_year, 8, 1)
CROSS JOIN LATERAL (SELECT DISTINCT 1 + floor(random() * 60)::int AS c FROM generate_series(1, 2 + (s.id % 2)) g WHERE s.id > 0) pick
CROSS JOIN LATERAL (SELECT random() < 0.06 AS w WHERE s.id > 0) wd
WHERE s.status = 'enrolled' OR t.starts_on < make_date(s.cohort_year + 1, 8, 1);
CREATE INDEX enrollments_term_idx ON sis.enrollments (term);
ANALYZE;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'reporter') THEN CREATE ROLE reporter LOGIN PASSWORD 'reporter'; END IF;
END $$;
GRANT USAGE ON SCHEMA sis TO reporter;
GRANT SELECT ON ALL TABLES IN SCHEMA sis TO reporter;
