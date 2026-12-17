import { createContext, useContext } from "react";

export const LandingPreviewContext = createContext(false);
export const useLandingPreview = () => useContext(LandingPreviewContext);
