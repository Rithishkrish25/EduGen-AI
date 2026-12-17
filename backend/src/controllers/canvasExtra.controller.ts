import { NextFunction, Request, Response } from "express";
import {
  addModuleItem,
  createInboxThread,
  createModule,
  createOutcomeLink,
  deleteModule,
  deleteModuleItem,
  deleteOutcomeLink,
  getInboxThread,
  getStaffOutcomes,
  getStudentOutcomes,
  listInboxContacts,
  listInboxThreads,
  listStaffModules,
  listStudentModules,
  markInboxThreadRead,
  reorderModuleItems,
  reorderModules,
  replyToInboxThread,
  setModuleItemCompletion,
  updateModule,
  updateModuleItem,
} from "../services/canvasExtra.service";
import { handleKnownError } from "../utils/errors";

/**
 * Canvas extras handlers (Task C): outcome mastery, course modules,
 * inbox. Envelope matches the rest of the API:
 * { success: true, ... } / { success: false, message }.
 */

type Handler = (
  req: Request,
  res: Response,
  next: NextFunction
) => Promise<void>;

function wrap(
  status: number,
  run: (req: Request) => Promise<object>
): Handler {
  return async (req, res, next) => {
    try {
      const payload = await run(req);
      res.status(status).json({ success: true, ...payload });
    } catch (error) {
      handleKnownError(error, res, next);
    }
  };
}

const body = (req: Request): Record<string, unknown> =>
  (req.body ?? {}) as Record<string, unknown>;

/* Outcomes */
export const getStaffOutcomesHandler = wrap(200, async (req) =>
  getStaffOutcomes(req.user!.id, req.user!.role, req.query.subjectId)
);
export const getStudentOutcomesHandler = wrap(200, async (req) =>
  getStudentOutcomes(req.user!.id, req.query.subjectId)
);
export const createOutcomeLinkHandler = wrap(201, async (req) => ({
  link: await createOutcomeLink(req.user!.id, req.user!.role, body(req)),
}));
export const deleteOutcomeLinkHandler = wrap(200, async (req) => {
  await deleteOutcomeLink(req.user!.id, req.user!.role, req.params.id);
  return { message: "Outcome link removed" };
});

/* Modules */
export const listStaffModulesHandler = wrap(200, async (req) =>
  listStaffModules(req.user!.id, req.user!.role, req.query.subjectId)
);
export const createModuleHandler = wrap(201, async (req) => ({
  module: await createModule(req.user!.id, req.user!.role, body(req)),
}));
export const updateModuleHandler = wrap(200, async (req) => ({
  module: await updateModule(
    req.user!.id,
    req.user!.role,
    req.params.id,
    body(req)
  ),
}));
export const deleteModuleHandler = wrap(200, async (req) => {
  await deleteModule(req.user!.id, req.user!.role, req.params.id);
  return { message: "Module deleted" };
});
export const reorderModulesHandler = wrap(200, async (req) =>
  reorderModules(req.user!.id, req.user!.role, body(req))
);
export const addModuleItemHandler = wrap(201, async (req) => ({
  item: await addModuleItem(
    req.user!.id,
    req.user!.role,
    req.params.id,
    body(req)
  ),
}));
export const updateModuleItemHandler = wrap(200, async (req) => ({
  item: await updateModuleItem(
    req.user!.id,
    req.user!.role,
    req.params.id,
    req.params.itemId,
    body(req)
  ),
}));
export const deleteModuleItemHandler = wrap(200, async (req) => {
  await deleteModuleItem(
    req.user!.id,
    req.user!.role,
    req.params.id,
    req.params.itemId
  );
  return { message: "Module item removed" };
});
export const reorderModuleItemsHandler = wrap(200, async (req) => ({
  items: await reorderModuleItems(
    req.user!.id,
    req.user!.role,
    req.params.id,
    body(req)
  ),
}));
export const listStudentModulesHandler = wrap(200, async (req) =>
  listStudentModules(req.user!.id, req.query.subjectId)
);
export const setModuleItemCompletionHandler = wrap(200, async (req) =>
  setModuleItemCompletion(
    req.user!.id,
    req.params.itemId,
    body(req)
  )
);

/* Inbox (shared by staff + student routers) */
export const listInboxThreadsHandler = wrap(200, async (req) =>
  listInboxThreads(req.user!.id)
);
export const listInboxContactsHandler = wrap(200, async (req) =>
  listInboxContacts(
    req.user!.id,
    req.user!.role,
    req.query.subjectId
  )
);
export const createInboxThreadHandler = wrap(201, async (req) =>
  createInboxThread(req.user!.id, req.user!.role, body(req))
);
export const getInboxThreadHandler = wrap(200, async (req) =>
  getInboxThread(req.user!.id, req.params.id)
);
export const replyToInboxThreadHandler = wrap(201, async (req) => ({
  message: await replyToInboxThread(
    req.user!.id,
    req.user!.role,
    req.params.id,
    body(req)
  ),
}));
export const markInboxThreadReadHandler = wrap(200, async (req) =>
  markInboxThreadRead(req.user!.id, req.params.id)
);
