import { NextFunction, Request, Response } from "express";
import { getStudentWeakTopics } from "../services/weakTopics.service";
import { handleKnownError } from "../utils/errors";

/** GET /student/weak-topics — analysis of the signed-in student's own attempts. */
export async function getWeakTopicsHandler(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const analysis = await getStudentWeakTopics(req.user!.id);
    res.json({ success: true, analysis });
  } catch (error) {
    handleKnownError(error, res, next);
  }
}
