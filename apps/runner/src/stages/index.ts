import type { StageName } from "@autoship/core";
import { BuildStage } from "./build.ts";
import { DatabaseStage } from "./database.ts";
import { DesignStage } from "./design.ts";
import { DomainStage } from "./domain.ts";
import { IntakeStage } from "./intake.ts";
import { MobileStage } from "./mobile.ts";
import { QaStage } from "./qa.ts";
import { ReportStage } from "./report.ts";
import { ShipStage } from "./ship.ts";
import type { StageExecutor } from "./types.ts";
import { WorkspaceStage } from "./workspace.ts";

export function defaultExecutors(): Record<StageName, StageExecutor> {
  return {
    INTAKE: new IntakeStage(),
    WORKSPACE: new WorkspaceStage(),
    DESIGN: new DesignStage(),
    DATABASE: new DatabaseStage(),
    BUILD: new BuildStage(),
    QA: new QaStage(),
    SHIP: new ShipStage(),
    DOMAIN: new DomainStage(),
    MOBILE: new MobileStage(),
    REPORT: new ReportStage(),
  };
}
