import { Router, type IRouter } from "express";
import healthRouter from "./health";
import omskdvizhRouter from "./omskdvizh";
import telegramRouter from "./telegram";

const router: IRouter = Router();
router.use(healthRouter);
router.use(telegramRouter);
router.use(omskdvizhRouter);
export default router;
