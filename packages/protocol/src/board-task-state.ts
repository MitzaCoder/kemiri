import { Type } from "typebox";

export const BoardTaskStateKindSchema = Type.Union([Type.Literal("failed"), Type.Literal("answer_needed"), Type.Literal("steps_needed"), Type.Literal("clarifying"), Type.Literal("review"), Type.Literal("working"), Type.Literal("paused"), Type.Literal("blocked_by_task"), Type.Literal("waiting_outside"), Type.Literal("todo"), Type.Literal("done"), Type.Literal("dropped")]);
