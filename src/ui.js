import { createContext, useContext } from "react";

export const UI = createContext(null);
export const useUi = () => useContext(UI);
