import { Router } from "express";
import { listProducts, getProduct } from "../controllers/catalog-controller.js";

export const catalogRouter = Router();

catalogRouter.get("/products", listProducts);
catalogRouter.get("/products/:id", getProduct);
