import { createContext } from "react";
import type { AnyCellType } from "../store/types";

/** The cell type of the cell being edited; `useCellEditor` reads its `fromText` when the codec has no `toValue`. */
export const EditingCellTypeContext = createContext<AnyCellType | null>(null);
