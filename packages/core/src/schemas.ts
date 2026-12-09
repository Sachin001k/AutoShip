import { z } from "zod";

/** What a student project ships to. A project may target any mix of these. */
export const TargetSchema = z.enum(["web", "android", "ios"]);
export type Target = z.infer<typeof TargetSchema>;

export const RegistrarSchema = z.enum(["hostinger", "godaddy", "manual"]);
export type Registrar = z.infer<typeof RegistrarSchema>;

/** Input for one run: what you type on the CLI (later: the web/mobile "New job" form). */
export const JobInputSchema = z.object({
  studentName: z.string().min(1),
  repoUrl: z.string().min(1).describe("GitHub URL or owner/name; created under your account if missing"),
  docPath: z.string().min(1),
  prompt: z.string().default(""),
  targets: z.array(TargetSchema).min(1).default(["web"]),
  domain: z.string().optional(),
  registrar: RegistrarSchema.default("manual"),
  /** Submit store builds to Play Console (internal track) / TestFlight after the production build. */
  submitToStores: z.boolean().default(false),
});
export type JobInput = z.infer<typeof JobInputSchema>;

/** spec.json — written by the Intake agent, read by every later stage. */
export const SpecSchema = z.object({
  appName: z.string(),
  summary: z.string(),
  targets: z.array(TargetSchema).min(1),
  roles: z.array(z.object({ name: z.string(), description: z.string() })),
  entities: z.array(
    z.object({
      name: z.string(),
      fields: z.array(z.object({ name: z.string(), type: z.string(), required: z.boolean().default(true) })),
    }),
  ),
  screens: z.array(
    z.object({
      name: z.string(),
      route: z.string(),
      platforms: z.array(TargetSchema),
      purpose: z.string(),
    }),
  ),
  features: z.array(z.object({ id: z.string(), title: z.string(), description: z.string() })),
  acceptanceCriteria: z.array(
    z.object({ id: z.string(), featureId: z.string(), text: z.string(), platforms: z.array(TargetSchema) }),
  ),
  openQuestions: z.array(z.string()).default([]),
});
export type Spec = z.infer<typeof SpecSchema>;

/**
 * autoship.json — written by the Architect agent at the student repo root.
 * Tells the code stages (Ship, Domain, Mobile) where each app lives, so they never guess.
 */
export const ManifestSchema = z.object({
  appName: z.string(),
  packageManager: z.enum(["npm", "pnpm"]).default("npm"),
  web: z
    .object({
      dir: z.string().default("."),
      framework: z.literal("nextjs").default("nextjs"),
      devCommand: z.string().default("npm run dev"),
      devUrl: z.string().default("http://localhost:3000"),
    })
    .optional(),
  mobile: z
    .object({
      dir: z.string(),
      framework: z.literal("expo").default("expo"),
      /** iOS bundle identifier, e.g. com.autoship.studentapp */
      iosBundleId: z.string().optional(),
      /** Android application id, e.g. com.autoship.studentapp */
      androidPackage: z.string().optional(),
      /** Command the QA agent uses to run the app in a browser (react-native-web). */
      webPreviewCommand: z.string().default("npx expo start --web --port 8081"),
      webPreviewUrl: z.string().default("http://localhost:8081"),
    })
    .optional(),
  supabase: z.object({ migrationsDir: z.string().default("supabase/migrations") }).default({
    migrationsDir: "supabase/migrations",
  }),
});
export type Manifest = z.infer<typeof ManifestSchema>;

/** qa-result.json — written by the QA agent next to qa-report.md. */
export const QaResultSchema = z.object({
  passed: z.boolean(),
  criteria: z.array(
    z.object({ id: z.string(), status: z.enum(["pass", "fail", "skipped"]), note: z.string().default("") }),
  ),
});
export type QaResult = z.infer<typeof QaResultSchema>;
