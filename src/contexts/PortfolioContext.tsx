"use client";

import { createContext, useContext, ReactNode } from "react";
import { usePortfolio } from "@/lib/usePortfolio";

type PortfolioContextValue = ReturnType<typeof usePortfolio>;

const PortfolioContext = createContext<PortfolioContextValue | undefined>(
  undefined,
);

export function PortfolioProvider({ children }: { children: ReactNode }) {
  const portfolio = usePortfolio("all");
  return (
    <PortfolioContext.Provider value={portfolio}>
      {children}
    </PortfolioContext.Provider>
  );
}

export function usePortfolioContext(): PortfolioContextValue {
  const context = useContext(PortfolioContext);
  if (!context) {
    throw new Error(
      "usePortfolioContext must be used within PortfolioProvider",
    );
  }
  return context;
}
