import { balances } from "@soyman/shared";
import type { AuthedRequest } from "../services/auth";
import { book, execute, LedgerError, meetingPrice } from "../services/ledger";
import { Router } from "express";
import { totalEarnings } from "../services/finance";

export const financeRouter = Router();

financeRouter.get("/summary", (_req, res) => {
  res.json(totalEarnings());
});

financeRouter.get("/:campaign/ledger", (req:AuthedRequest,res,next)=>{
  if (req.user?.role!=="gm") return res.sendStatus(403);
  try {
    const b=book(Number(req.params.campaign));
    res.set("Cache-Control","no-store").json({revision:b.revision,entries:b.entries,rows:balances(b.entries).rows,
      meetings:b.meetings.map(m=>({...m,price:meetingPrice(b,m)})),roster:b.roster});
  } catch(e) {
    if (e instanceof LedgerError) return res.status(404).json({error:e.message});
    next(e);
  }
});

financeRouter.post("/:campaign/ledger", (req:AuthedRequest,res,next)=>{
  if (req.user?.role!=="gm") return res.sendStatus(403);
  try {
    const {result,replay}=execute(Number(req.params.campaign),req.user.id,req.body);
    res.locals.replayed=replay;
    res.json(result);
  } catch(e) {
    if (e instanceof LedgerError) return res.status(409).json({error:e.message});
    next(e);
  }
});
