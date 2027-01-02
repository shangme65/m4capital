"use client";
import { useSession } from "next-auth/react";
import { useState, useEffect, useMemo, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import Image from "next/image";
import { getCurrencyFlagUrl } from "@/lib/currency-flags";
import { useModal } from "@/contexts/ModalContext";
import { useNotifications, Transaction } from "@/contexts/NotificationContext";
import { useToast } from "@/contexts/ToastContext";
import { useTheme } from "@/contexts/ThemeContext";
import {
  CryptoMarketProvider,
  useCryptoPrices,
} from "@/components/client/CryptoMarketProvider";
import { usePortfolioContext } from "@/contexts/PortfolioContext";
import TransactionDetailsModal from "@/components/client/TransactionDetailsModal";
import AssetDetailsModal from "@/components/client/AssetDetailsModal";
import AddCryptoModal from "@/components/client/AddCryptoModal";
import { CryptoIcon } from "@/components/icons/CryptoIcon";
import { useCurrency } from "@/contexts/CurrencyContext";
import {
  getCurrencySymbol,
  formatCurrency as formatCurrencyUtil,
} from "@/lib/currencies";
import { getCryptoMetadata } from "@/lib/crypto-constants";
import { ArrowRight, RefreshCw } from "lucide-react";
import { useVerificationGate } from "@/hooks/useVerificationGate";
import VerificationRequiredModal from "@/components/client/VerificationRequiredModal";
import PendingDepositsWidget from "@/components/client/PendingDepositsWidget";
import SignalStrength from "@/components/client/SignalStrength";
import {
  formatCryptoAmount,
  truncateCurrencyString,
} from "@/lib/format-crypto-amount";
import {
  BalanceCardSkeleton,
  PortfolioGridSkeleton,
  TransactionHistorySkeleton,
} from "@/components/ui/LoadingSkeletons";

// Force dynamic rendering for this page
export const dynamic = "force-dynamic";

// Dashboard content component with crypto integration
function DashboardContent() {
  const { data: session, status } = useSession();
  const { preferredCurrency, convertAmount, formatAmount, exchangeRates } =
    useCurrency();
  const { resolvedTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  const isDark = mounted ? resolvedTheme === "dark" : true;
  const router = useRouter();
  const searchParams = useSearchParams();

  // Get portfolio first to know which symbols to fetch
  const {
    portfolio,
    isLoading: portfolioLoading,
    error: portfolioError,
    refetch,
  } = usePortfolioContext();

  // Optimistic updates state - tracks local changes before server confirmation
  const [optimisticAssets, setOptimisticAssets] = useState<{
    added: string[];
    removed: string[];
  }>({
    added: [],
    removed: [],
  });

  // Memoize portfolio symbols to prevent unnecessary re-subscriptions
  // Include optimistically added assets in price subscriptions
  const portfolioSymbols = useMemo(() => {
    const baseSymbols =
      portfolio?.portfolio?.assets?.map((a: any) => a.symbol) || [];
    const allSymbols = [...baseSymbols, ...optimisticAssets.added];
    // Remove duplicates
    return [...new Set(allSymbols)];
  }, [portfolio?.portfolio?.assets, optimisticAssets.added]);

  // Re-enabled: Fetch real-time crypto prices for portfolio assets
  const cryptoPrices = useCryptoPrices(portfolioSymbols);

  const {
    openDepositModal,
    openWithdrawModal,
    openBuyModal,
    openTransferModal,
    openConvertModal,
    openSellModal,
  } = useModal();
  const { recentActivity, refetchTransactions } = useNotifications();
  const { showSuccess, showError } = useToast();
  const {
    requireVerification,
    showVerificationModal,
    setShowVerificationModal,
    pendingAction,
    kycStatus,
  } = useVerificationGate();
  const [lastUpdated, setLastUpdated] = useState("Just now");
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [selectedTransaction, setSelectedTransaction] =
    useState<Transaction | null>(null);
  const [showTransactionDetails, setShowTransactionDetails] = useState(false);
  const [selectedAsset, setSelectedAsset] = useState<any>(null);

  const [showAssetDetails, setShowAssetDetails] = useState(false);
  const [showAllAssets, setShowAllAssets] = useState(false);
  const [showAllActivity, setShowAllActivity] = useState(false);
  const [activeView, setActiveView] = useState<"crypto" | "history">("crypto");
  const [showAddCryptoModal, setShowAddCryptoModal] = useState(false);
  const [showBalances, setShowBalances] = useState(true);
  const [traderoomBalance, setTraderoomBalance] = useState<number>(0);

  // Check URL for asset parameter on mount to restore modal state after refresh
  const urlAssetSymbol = searchParams.get("asset");

  // Load activeView and showBalances from localStorage after mount to avoid hydration mismatch
  useEffect(() => {
    const savedView = localStorage.getItem("dashboardActiveView") as
      | "crypto"
      | "history";
    if (savedView) {
      setActiveView(savedView);
    }

    const savedShowBalances = localStorage.getItem("showBalances");
    if (savedShowBalances !== null) {
      setShowBalances(savedShowBalances === "true");
    }
  }, []);

  // Persist activeView to localStorage
  useEffect(() => {
    if (typeof window !== "undefined") {
      localStorage.setItem("dashboardActiveView", activeView);
    }
  }, [activeView]);

  // Persist showBalances to localStorage
  useEffect(() => {
    if (typeof window !== "undefined") {
      localStorage.setItem("showBalances", showBalances.toString());
    }
  }, [showBalances]);

  // Fetch traderoom balance from API
  useEffect(() => {
    const fetchTraderoomBalance = async () => {
      try {
        const response = await fetch("/api/user/balance");
        if (response.ok) {
          const data = await response.json();
          // Use the dedicated traderoomBalance field (not realBalance)
          setTraderoomBalance(data.traderoomBalance || 0);
        }
      } catch (error) {
        console.error("Failed to fetch traderoom balance:", error);
      }
    };
    fetchTraderoomBalance();
  }, []);

  // Set mounted state to prevent hydration mismatch
  useEffect(() => {
    setMounted(true);
  }, []);

  // Clear URL asset param on page load/refresh to prevent stale modal restoration
  // User should return to clean dashboard after refresh
  useEffect(() => {
    if (urlAssetSymbol) {
      // Clear the URL param without reloading the page
      window.history.replaceState(null, "", "/dashboard");
    }
  }, []); // Only run once on mount

  // Handle browser back button - close modal if open
  useEffect(() => {
    const handlePopState = () => {
      // Check current URL - if no asset param, close modal
      const currentUrl = new URL(window.location.href);
      if (!currentUrl.searchParams.get("asset") && showAssetDetails) {
        setShowAssetDetails(false);
        setSelectedAsset(null);
      }
    };

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [showAssetDetails]);

  // Removed "Just now" timer to prevent unnecessary re-renders

  // Redirect if no session (Suspense boundary handles loading state)
  if (status === "loading") {
    return null; // Let Suspense boundary show loading
  }

  if (!session) {
    return null; // Auth check handled by layout
  }

  const handleTransactionClick = (activity: Transaction) => {
    // Generate realistic crypto transaction hash based on asset type
    const generateCryptoHash = (asset: string, id: string) => {
      // Create deterministic hash from transaction ID for consistency
      const seed = id + asset;
      let hash = "";
      for (let i = 0; i < seed.length; i++) {
        hash += seed.charCodeAt(i).toString(16);
      }

      // Bitcoin and Bitcoin-based coins use base58 format (no 0, O, I, l)
      if (["BTC", "LTC", "BCH"].includes(asset)) {
        const base58Chars =
          "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
        let btcHash = "";
        for (let i = 0; i < 64; i++) {
          const index =
            parseInt(hash.substr(i * 2, 2) || "00", 16) % base58Chars.length;
          btcHash += base58Chars[index];
        }
        return btcHash;
      }

      // Ethereum and ERC-20 tokens use 0x + 64 hex chars
      if (["ETH", "USDT", "USDC", "ETC"].includes(asset)) {
        const hexHash =
          "0x" + (hash + hash + hash).substr(0, 64).padEnd(64, "0");
        return hexHash;
      }

      // XRP uses uppercase hex
      if (asset === "XRP") {
        return (hash + hash).substr(0, 64).toUpperCase().padEnd(64, "0");
      }

      // TRX (Tron) uses base58 similar to Bitcoin
      if (asset === "TRX") {
        const base58Chars =
          "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
        let trxHash = "";
        for (let i = 0; i < 64; i++) {
          const index =
            parseInt(hash.substr(i * 2, 2) || "00", 16) % base58Chars.length;
          trxHash += base58Chars[index];
        }
        return trxHash;
      }

      // Default: hex format
      return "0x" + (hash + hash + hash).substr(0, 64).padEnd(64, "0");
    };

    // Helper to get crypto name from symbol
    const getCryptoName = (symbol: string): string => {
      const cryptoNames: Record<string, string> = {
        BTC: "Bitcoin",
        ETH: "Ethereum",
        ETC: "Ethereum Classic",
        LTC: "Litecoin",
        XRP: "Ripple",
        USDC: "USD Coin",
        USDT: "Tether",
        SOL: "Solana",
        DOGE: "Dogecoin",
        BNB: "BNB",
        TRX: "Tron",
        BCH: "Bitcoin Cash",
        TON: "Toncoin",
      };
      return cryptoNames[symbol] || symbol;
    };

    // Helper to get network name from asset
    const getNetworkName = (symbol: string): string => {
      const networks: Record<string, string> = {
        BTC: "Bitcoin Network",
        ETH: "Ethereum Network",
        ETC: "Ethereum Classic Network",
        LTC: "Litecoin Network",
        XRP: "XRP Ledger",
        USDC: "Ethereum Network (ERC-20)",
        USDT: "Ethereum Network (ERC-20)",
        USDTERC20: "Ethereum Network (ERC-20)",
        USDTTRC20: "Tron Network (TRC-20)",
        SOL: "Solana Network",
        DOGE: "Dogecoin Network",
        BNB: "BNB Smart Chain",
        TRX: "Tron Network",
        BCH: "Bitcoin Cash Network",
        TON: "TON Network",
      };
      return networks[symbol] || `${symbol} Network`;
    };

    // Get proper payment method display from method field
    const getPaymentMethodDisplay = (
      method: string | undefined,
      asset: string,
    ): string => {
      if (!method) return `${getCryptoName(asset)} (${asset})`;

      // Parse NOWPAYMENTS_XXX format
      if (method.startsWith("NOWPAYMENTS_")) {
        const cryptoCode = method
          .replace("NOWPAYMENTS_", "")
          .replace("_INVOICE", "");
        return `${getCryptoName(cryptoCode)} (${cryptoCode})`;
      }

      return method;
    };

    // Get the asset symbol from the activity
    const assetSymbol = activity.asset?.split(" ")[0] || "BTC";

    // Enhance transaction with additional details for the modal
    const enhancedTransaction = {
      ...activity,
      date: activity.date || new Date(activity.timestamp),
      fee: activity.type === "deposit" ? activity.value * 0.02 : undefined,
      method:
        activity.type === "deposit"
          ? getPaymentMethodDisplay(activity.method, assetSymbol)
          : undefined,
      description: `${activity.type} transaction for ${activity.asset}`,
      confirmations:
        activity.status === "pending" ? activity.confirmations || 0 : 6,
      maxConfirmations: 6,
      hash:
        activity.status !== "failed"
          ? activity.hash || generateCryptoHash(assetSymbol, activity.id)
          : undefined,
      network: getNetworkName(assetSymbol),
      address: activity.address || undefined,
    };

    setSelectedTransaction(enhancedTransaction);
    setShowTransactionDetails(true);
  };

  // Dynamic user assets with real-time prices for ALL cryptocurrencies
  // Only show actual portfolio assets - no mock/default data
  const userAssets =
    portfolio?.portfolio.assets && portfolio.portfolio.assets.length > 0
      ? portfolio.portfolio.assets
          .map((asset: any) => {
            const metadata = getCryptoMetadata(asset.symbol);

            // Get real-time price from CryptoMarketProvider
            const realtimePrice = cryptoPrices[asset.symbol];
            const currentPrice =
              realtimePrice?.price || asset.averagePrice || 0;
            const priceChange = realtimePrice?.changePercent24h || 0;

            return {
              symbol: asset.symbol,
              name: metadata.name,
              network: metadata.network,
              amount: asset.amount,
              currentPrice: currentPrice,
              value: currentPrice * asset.amount,
              change: priceChange,
              icon: metadata.icon,
              color: metadata.gradient,
              metadata: metadata,
            };
          })
          .sort((a: any, b: any) => b.value - a.value) // Sort by asset value highest first
      : [];

  // Calculate dynamic portfolio value based on real-time prices
  // Include both crypto assets AND available balance
  const cryptoAssetsValue = portfolioLoading
    ? 0
    : userAssets.reduce((total, asset) => total + asset.value, 0);

  // Get the raw balance and its stored currency
  const availableBalance = portfolio?.portfolio?.balance
    ? parseFloat(portfolio.portfolio.balance.toString())
    : 0;
  const balanceCurrency = portfolio?.portfolio?.balanceCurrency || "USD";

  // Convert available balance to USD for portfolio calculation
  // cryptoAssetsValue is already in USD (crypto prices are in USD)
  // We need to convert availableBalance to USD before adding
  const getAvailableBalanceInUSD = (): number => {
    if (balanceCurrency === "USD") {
      return availableBalance;
    }
    // Convert from balance currency to USD
    // exchangeRates is { "BRL": 5.36, "EUR": 0.95, ... } (rate to convert 1 USD to that currency)
    const rate = exchangeRates?.[balanceCurrency] ?? 1;
    return rate > 0 ? availableBalance / rate : availableBalance;
  };

  // Portfolio value in USD (for conversion to user's preferred currency)
  const portfolioValueInUSD = cryptoAssetsValue + getAvailableBalanceInUSD();

  // Helper function to format balance correctly
  // If stored currency matches preferred currency, show directly (no conversion)
  // Otherwise, convert from stored currency to preferred currency
  const formatBalanceDisplay = (balance: number): string => {
    if (balanceCurrency === preferredCurrency) {
      // Same currency - show directly without conversion
      const formatted = `${getCurrencySymbol(preferredCurrency)}${balance.toLocaleString(
        undefined,
        {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        },
      )}`;
      return truncateCurrencyString(formatted, 18);
    }
    // Different currency - need to convert from balanceCurrency to preferredCurrency
    // First convert from balanceCurrency to USD, then formatAmount converts USD to preferredCurrency
    const balanceInUSD = getAvailableBalanceInUSD();
    return truncateCurrencyString(formatAmount(balanceInUSD, 2), 18);
  };

  // Currency accent colors based on dominant flag color
  const getCurrencyAccentColor = (
    currency: string,
  ): { primary: string; secondary: string; glow: string } => {
    const colors: Record<
      string,
      { primary: string; secondary: string; glow: string }
    > = {
      BRL: {
        primary: "#009C3B",
        secondary: "#FFDF00",
        glow: "rgba(0,156,59,0.4)",
      },
      USD: {
        primary: "#3C3B6E",
        secondary: "#B22234",
        glow: "rgba(178,34,52,0.4)",
      },
      EUR: {
        primary: "#003399",
        secondary: "#FFCC00",
        glow: "rgba(0,51,153,0.4)",
      },
      GBP: {
        primary: "#CF142B",
        secondary: "#00247D",
        glow: "rgba(207,20,43,0.4)",
      },
      NGN: {
        primary: "#008751",
        secondary: "#FFFFFF",
        glow: "rgba(0,135,81,0.4)",
      },
      ZAR: {
        primary: "#007A4D",
        secondary: "#FFB612",
        glow: "rgba(0,122,77,0.4)",
      },
      KES: {
        primary: "#BB0000",
        secondary: "#006600",
        glow: "rgba(187,0,0,0.4)",
      },
      GHS: {
        primary: "#006B3F",
        secondary: "#FCD116",
        glow: "rgba(0,107,63,0.4)",
      },
      JPY: {
        primary: "#BC002D",
        secondary: "#FFFFFF",
        glow: "rgba(188,0,45,0.4)",
      },
      CAD: {
        primary: "#FF0000",
        secondary: "#FFFFFF",
        glow: "rgba(255,0,0,0.4)",
      },
      AUD: {
        primary: "#00008B",
        secondary: "#FF0000",
        glow: "rgba(0,0,139,0.4)",
      },
      CHF: {
        primary: "#FF0000",
        secondary: "#FFFFFF",
        glow: "rgba(255,0,0,0.4)",
      },
      CNY: {
        primary: "#DE2910",
        secondary: "#FFDE00",
        glow: "rgba(222,41,16,0.4)",
      },
      INR: {
        primary: "#FF9933",
        secondary: "#138808",
        glow: "rgba(255,153,51,0.4)",
      },
      MXN: {
        primary: "#006847",
        secondary: "#CE1126",
        glow: "rgba(0,104,71,0.4)",
      },
      TRY: {
        primary: "#E30A17",
        secondary: "#FFFFFF",
        glow: "rgba(227,10,23,0.4)",
      },
      SAR: {
        primary: "#006C35",
        secondary: "#FFFFFF",
        glow: "rgba(0,108,53,0.4)",
      },
      AED: {
        primary: "#00732F",
        secondary: "#FF0000",
        glow: "rgba(0,115,47,0.4)",
      },
      SGD: {
        primary: "#EF3340",
        secondary: "#FFFFFF",
        glow: "rgba(239,51,64,0.4)",
      },
      KGS: {
        primary: "#E8112D",
        secondary: "#FFCC00",
        glow: "rgba(232,17,45,0.4)",
      },
      KZT: {
        primary: "#00AFCA",
        secondary: "#FFE800",
        glow: "rgba(0,175,202,0.4)",
      },
      UZS: {
        primary: "#1EB53A",
        secondary: "#0099B5",
        glow: "rgba(30,181,58,0.4)",
      },
      PKR: {
        primary: "#01411C",
        secondary: "#FFFFFF",
        glow: "rgba(1,65,28,0.4)",
      },
      BDT: {
        primary: "#006A4E",
        secondary: "#F42A41",
        glow: "rgba(0,106,78,0.4)",
      },
      EGP: {
        primary: "#CE1126",
        secondary: "#000000",
        glow: "rgba(206,17,38,0.4)",
      },
      MAD: {
        primary: "#C1272D",
        secondary: "#006233",
        glow: "rgba(193,39,45,0.4)",
      },
      DZD: {
        primary: "#006233",
        secondary: "#D21034",
        glow: "rgba(0,98,51,0.4)",
      },
      KWD: {
        primary: "#007A3D",
        secondary: "#CE1126",
        glow: "rgba(0,122,61,0.4)",
      },
      QAR: {
        primary: "#8D1B3D",
        secondary: "#FFFFFF",
        glow: "rgba(141,27,61,0.4)",
      },
      THB: {
        primary: "#A51931",
        secondary: "#2D2A4A",
        glow: "rgba(165,25,49,0.4)",
      },
      IDR: {
        primary: "#CE1126",
        secondary: "#FFFFFF",
        glow: "rgba(206,17,38,0.4)",
      },
      MYR: {
        primary: "#CC0001",
        secondary: "#010066",
        glow: "rgba(204,0,1,0.4)",
      },
      VND: {
        primary: "#DA251D",
        secondary: "#FFFF00",
        glow: "rgba(218,37,29,0.4)",
      },
      TWD: {
        primary: "#FE0000",
        secondary: "#000095",
        glow: "rgba(254,0,0,0.4)",
      },
      HKD: {
        primary: "#DE2910",
        secondary: "#FFDE00",
        glow: "rgba(222,41,16,0.4)",
      },
      KRW: {
        primary: "#CD2E3A",
        secondary: "#003478",
        glow: "rgba(205,46,58,0.4)",
      },
      CZK: {
        primary: "#D7141A",
        secondary: "#11457E",
        glow: "rgba(215,20,26,0.4)",
      },
      PLN: {
        primary: "#DC143C",
        secondary: "#FFFFFF",
        glow: "rgba(220,20,60,0.4)",
      },
      HUF: {
        primary: "#CE2939",
        secondary: "#477050",
        glow: "rgba(206,41,57,0.4)",
      },
      RON: {
        primary: "#002B7F",
        secondary: "#FCD116",
        glow: "rgba(0,43,127,0.4)",
      },
      CLP: {
        primary: "#D52B1E",
        secondary: "#003087",
        glow: "rgba(213,43,30,0.4)",
      },
      COP: {
        primary: "#FCD116",
        secondary: "#003087",
        glow: "rgba(252,209,22,0.4)",
      },
      ARS: {
        primary: "#74ACDF",
        secondary: "#FFFFFF",
        glow: "rgba(116,172,223,0.4)",
      },
      PEN: {
        primary: "#D91023",
        secondary: "#FFFFFF",
        glow: "rgba(217,16,35,0.4)",
      },
    };
    return (
      colors[currency] || {
        primary: "#6366f1",
        secondary: "#818cf8",
        glow: "rgba(99,102,241,0.4)",
      }
    );
  };

  // Income percent: measure change of user's money (deposits + received + earnings)
  // Use server-provided periodIncomePercent when available for selected period
  const incomePercent =
    portfolio &&
    portfolio.portfolio &&
    typeof portfolio.portfolio.periodIncomePercent === "number"
      ? portfolio.portfolio.periodIncomePercent
      : 0;

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      await Promise.all([refetch(), refetchTransactions()]);
      setLastUpdated("Just now");
      showSuccess("Portfolio data refreshed");
    } catch (error) {
      showError("Failed to refresh data");
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleDeposit = () => {
    if (!requireVerification("deposit")) return;
    openDepositModal();
  };

  const handleWithdraw = () => {
    if (!requireVerification("withdraw")) return;
    openWithdrawModal();
  };

  const handleBuy = () => {
    if (!requireVerification("buy")) return;
    openBuyModal();
  };

  const handleSell = () => {
    if (!requireVerification("sell")) return;
    openSellModal();
  };

  const handleTransfer = () => {
    if (!requireVerification("transfer")) return;
    openTransferModal();
  };

  const handleConvert = () => {
    if (!requireVerification("swap")) return;
    openConvertModal();
  };

  const handleAssetClick = (asset: any) => {
    setSelectedAsset(asset);
    setShowAssetDetails(true);
    // Update URL with asset symbol for persistence on refresh
    // Use replace to avoid adding to history stack
    window.history.replaceState(null, "", `/dashboard?asset=${asset.symbol}`);
  };

  // Close asset details and clear URL parameter
  const handleCloseAssetDetails = () => {
    setShowAssetDetails(false);
    setSelectedAsset(null);
    // Remove asset param from URL using replace (no history entry)
    window.history.replaceState(null, "", "/dashboard");
  };

  const handleViewAllAssets = () => {
    setShowAllAssets(true);
  };

  const handleAddCrypto = () => {
    console.log("Add Crypto button clicked");
    setShowAddCryptoModal(true);
  };

  const handleAddCryptoAsset = async (symbol: string, name: string) => {
    try {
      const response = await fetch("/api/portfolio/add-asset", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ symbol, name }),
      });

      const data = await response.json();

      if (!response.ok) {
        showError(data.error || "Failed to add cryptocurrency");
        return;
      }

      // Refresh portfolio data to show new asset
      await refetch();
      await refetchTransactions();

      // Show success message
      showSuccess(`${name} (${symbol}) added successfully!`);
    } catch (error) {
      console.error("Error adding crypto:", error);
      showError("Failed to add cryptocurrency. Please try again.");
    }
  };

  const handleRemoveCryptoAsset = async (symbol: string) => {
    try {
      const response = await fetch("/api/portfolio/remove-asset", {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ symbol }),
      });

      const data = await response.json();

      if (!response.ok) {
        showError(data.error || "Failed to remove cryptocurrency");
        return;
      }

      // Refresh portfolio data to reflect removal
      await refetch();
      await refetchTransactions();

      // Show success message
      showSuccess(`${symbol} removed successfully!`);
    } catch (error) {
      console.error("Error removing crypto:", error);
      showError("Failed to remove cryptocurrency. Please try again.");
    }
  };

  const handleViewAllActivity = () => {
    setShowAllActivity(true);
  };

  const getActivityIconData = (type: string) => {
    switch (type) {
      case "buy":
        return {
          bgColor: "bg-green-600",
          path: "M7 11l5-5m0 0l5 5m-5-5v12",
        };
      case "sell":
        return {
          bgColor: "bg-red-600",
          path: "M17 13l-5 5m0 0l-5-5m5 5V6",
        };
      case "deposit":
        return {
          bgColor: "bg-blue-600",
          path: "M12 6v6m0 0v6m0-6h6m-6 0H6",
        };
      case "withdraw":
        return {
          bgColor: "bg-gray-600",
          path: "M18 12H6",
        };
      case "convert":
        return {
          bgColor: "bg-orange-600",
          path: "M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4",
        };
      default:
        return {
          bgColor: "bg-gray-600",
          path: "M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z",
        };
    }
  };

  const getActivityIcon = (type: string) => {
    switch (type) {
      case "buy":
        return (
          <div className="w-8 h-8 bg-green-600 rounded-full flex items-center justify-center">
            <svg
              className="w-4 h-4 text-white"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M7 11l5-5m0 0l5 5m-5-5v12"
              />
            </svg>
          </div>
        );
      case "sell":
        return (
          <div className="w-8 h-8 bg-red-600 rounded-full flex items-center justify-center">
            <svg
              className="w-4 h-4 text-white"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M17 13l-5 5m0 0l-5-5m5 5V6"
              />
            </svg>
          </div>
        );
      case "deposit":
        return (
          <div className="w-8 h-8 bg-blue-600 rounded-full flex items-center justify-center">
            <svg
              className="w-4 h-4 text-white"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M12 6v6m0 0v6m0-6h6m-6 0H6"
              />
            </svg>
          </div>
        );
      case "withdraw":
        return (
          <div className="w-8 h-8 bg-gray-600 rounded-full flex items-center justify-center">
            <svg
              className="w-4 h-4 text-white"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M18 12H6"
              />
            </svg>
          </div>
        );
      case "convert":
        return (
          <div className="w-8 h-8 bg-orange-600 rounded-full flex items-center justify-center">
            <svg
              className="w-4 h-4 text-white"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4"
              />
            </svg>
          </div>
        );
      default:
        return (
          <div className="w-8 h-8 bg-gray-600 rounded-full flex items-center justify-center">
            <svg
              className="w-4 h-4 text-white"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M13 10V3L4 14h7v7l9-11h-7z"
              />
            </svg>
          </div>
        );
    }
  };

  return (
    <div>
      {/* Portfolio Section - Single 3D Card */}
      <div
        data-tutorial="portfolio-balance"
        className="relative rounded-2xl p-4 sm:p-6 overflow-hidden transition-all duration-300 mb-4 mt-4 sm:mt-5"
        style={{
          background: isDark
            ? "linear-gradient(145deg, #1e293b 0%, #0f172a 50%, #1e293b 100%)"
            : "linear-gradient(145deg, #ffffff 0%, #f8fafc 50%, #ffffff 100%)",
          boxShadow: isDark
            ? "0 20px 50px -10px rgba(0, 0, 0, 0.7), 0 10px 25px -5px rgba(0, 0, 0, 0.6), inset 0 2px 0 rgba(255, 255, 255, 0.1), inset 0 -2px 0 rgba(0, 0, 0, 0.4)"
            : "0 8px 30px -4px rgba(0, 0, 0, 0.25), 0 12px 40px -8px rgba(0, 0, 0, 0.15), inset 0 1px 0 rgba(255, 255, 255, 1), inset 0 -2px 6px rgba(0, 0, 0, 0.12), inset 3px 0 6px rgba(0, 0, 0, 0.08), inset -3px 0 6px rgba(0, 0, 0, 0.08)",
          border: isDark
            ? "1px solid rgba(255, 255, 255, 0.08)"
            : "1px solid rgba(0, 0, 0, 0.15)",
        }}
      >
        {/* Ambient glow effect */}
        <div
          className="absolute inset-0 opacity-30 pointer-events-none"
          style={{
            background: isDark
              ? "radial-gradient(ellipse at 50% 0%, rgba(59, 130, 246, 0.2) 0%, transparent 50%)"
              : "radial-gradient(ellipse at 50% 0%, rgba(59, 130, 246, 0.15) 0%, transparent 50%)",
          }}
        />

        {/* Portfolio Value Header */}
        <div className="relative z-10">
          <div className="flex items-center justify-between mb-2 sm:mb-3">
            <h1
              className={`text-lg sm:text-xl font-bold ${isDark ? "text-white" : "text-gray-900"}`}
            >
              Portfolio Value
            </h1>
          </div>

          <div className="mb-3 sm:mb-4">
            <div className="flex items-center gap-2">
              <div
                className={`text-xl sm:text-3xl font-bold mb-1 bg-clip-text text-transparent ${
                  isDark
                    ? "bg-gradient-to-r from-blue-400 via-white to-blue-400 drop-shadow-[0_2px_10px_rgba(59,130,246,0.2)] [text-shadow:_0_0_20px_rgba(59,130,246,0.1),_0_2px_4px_rgba(0,0,0,0.8)]"
                    : "bg-gradient-to-r from-blue-600 via-gray-900 to-blue-600 drop-shadow-[0_2px_10px_rgba(59,130,246,0.15)]"
                }`}
                style={{
                  WebkitTextStroke: isDark
                    ? "0.5px rgba(255,255,255,0.1)"
                    : "0.5px rgba(0,0,0,0.05)",
                }}
              >
                {portfolioLoading ? (
                  <div
                    className={`animate-pulse h-12 w-48 rounded ${isDark ? "bg-gray-700" : "bg-gray-300"}`}
                  ></div>
                ) : showBalances ? (
                  truncateCurrencyString(
                    formatAmount(portfolioValueInUSD || 0, 2),
                    18,
                  )
                ) : (
                  "••••••"
                )}
              </div>
              <button
                onClick={() => setShowBalances(!showBalances)}
                className={`hover:opacity-70 transition-opacity p-2 mb-1 ${isDark ? "text-gray-400" : "text-gray-500"}`}
                aria-label={showBalances ? "Hide balances" : "Show balances"}
              >
                {showBalances ? (
                  <svg
                    className="w-5 h-5 sm:w-6 sm:h-6"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
                    />
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"
                    />
                  </svg>
                ) : (
                  <svg
                    className="w-5 h-5 sm:w-6 sm:h-6"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21"
                    />
                  </svg>
                )}
              </button>
            </div>

            <div className="flex items-center gap-2">
              {portfolioLoading ? (
                <div
                  className={`animate-pulse h-6 w-24 rounded ${isDark ? "bg-gray-700" : "bg-gray-300"}`}
                ></div>
              ) : (
                <>
                  <span
                    className={`text-sm sm:text-base font-medium ${
                      incomePercent >= 0
                        ? isDark
                          ? "text-green-400"
                          : "text-green-600"
                        : isDark
                          ? "text-red-400"
                          : "text-red-600"
                    }`}
                  >
                    {incomePercent >= 0 ? "+" : ""}
                    {incomePercent.toFixed(2)}%
                  </span>
                  <span
                    className={`text-xs sm:text-sm ${isDark ? "text-gray-400" : "text-gray-500"}`}
                  >
                    24hrs
                  </span>
                  {/* Info icon for tooltip */}
                  <div className="group relative">
                    <svg
                      className={`w-4 h-4 cursor-help transition-colors ${isDark ? "text-gray-400 hover:text-gray-300" : "text-gray-500 hover:text-gray-600"}`}
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                      />
                    </svg>
                    {/* Tooltip */}
                    <div
                      className={`absolute bottom-full left-1/2 transform -translate-x-1/2 mb-2 w-64 p-2 text-xs rounded-lg shadow-lg opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-200 z-10 ${isDark ? "bg-gray-900 text-white border border-gray-700" : "bg-white text-gray-800 border border-gray-200"}`}
                    >
                      <div className="text-center">
                        This percentage measures changes to your account balance
                        from deposits, withdrawals and trading results (not
                        market price movement).
                      </div>
                      <div className="absolute top-full left-1/2 transform -translate-x-1/2 -mt-1">
                        <div
                          className={`border-4 border-transparent ${isDark ? "border-t-gray-900" : "border-t-white"}`}
                        ></div>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
            {portfolioError && (
              <div className="text-red-400 text-sm mt-2">
                Failed to load portfolio data: {portfolioError}
                <button
                  onClick={() => refetch()}
                  className="ml-2 underline hover:text-red-300"
                >
                  Retry
                </button>
              </div>
            )}
          </div>

          {/* Deposit & Withdraw Buttons */}
          <div className="flex gap-2 sm:gap-3 mb-4">
            <button
              data-tutorial="deposit-button"
              onClick={handleDeposit}
              className="flex-1 bg-gradient-to-r from-blue-600 to-blue-700 hover:from-blue-500 hover:to-blue-600 text-white px-4 sm:px-6 py-2.5 rounded-xl font-semibold transition-all text-xs sm:text-sm flex items-center justify-center gap-2 shadow-lg hover:shadow-blue-500/30"
              style={{
                boxShadow:
                  "0 4px 15px rgba(59, 130, 246, 0.3), inset 0 1px 0 rgba(255,255,255,0.2)",
              }}
            >
              <svg
                className="w-5 h-5"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M12 6v6m0 0v6m0-6h6m-6 0H6"
                />
              </svg>
              Deposit
            </button>
            <button
              data-tutorial="withdraw-button"
              onClick={handleWithdraw}
              className="flex-1 bg-gradient-to-r from-gray-700 to-gray-800 hover:from-gray-600 hover:to-gray-700 text-white px-4 sm:px-6 py-2.5 rounded-xl font-semibold border border-gray-600/50 transition-all text-xs sm:text-sm flex items-center justify-center gap-2 shadow-lg"
              style={{
                boxShadow:
                  "0 4px 15px rgba(0, 0, 0, 0.3), inset 0 1px 0 rgba(255,255,255,0.1)",
              }}
            >
              <svg
                className="w-5 h-5"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M18 12H6"
                />
              </svg>
              Withdraw
            </button>
          </div>

          {/* Balance Cards - Full Width */}
          <div className="space-y-1.5">
            {/* USD Balance Card */}
            <div
              data-tutorial="available-balance"
              className="relative w-full p-2.5 rounded-xl transition-all duration-300 overflow-hidden"
              style={{
                background: isDark
                  ? "linear-gradient(145deg, #0f172a 0%, #1e293b 50%, #0f172a 100%)"
                  : "linear-gradient(145deg, #ffffff 0%, #f8fafc 50%, #ffffff 100%)",
                boxShadow: isDark
                  ? "inset 0 2px 4px rgba(0, 0, 0, 0.4), inset 0 -1px 0 rgba(255, 255, 255, 0.05)"
                  : "0 8px 30px -4px rgba(0, 0, 0, 0.25), 0 12px 40px -8px rgba(0, 0, 0, 0.15), inset 0 1px 0 rgba(255, 255, 255, 1), inset 0 -2px 6px rgba(0, 0, 0, 0.12), inset 3px 0 6px rgba(0, 0, 0, 0.08), inset -3px 0 6px rgba(0, 0, 0, 0.08)",
                border: isDark
                  ? "1px solid rgba(59, 130, 246, 0.2)"
                  : "1px solid rgba(0, 0, 0, 0.15)",
              }}
            >
              <div className="relative z-10">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Image
                      src={getCurrencyFlagUrl(preferredCurrency)}
                      alt={`${preferredCurrency} flag`}
                      width={28}
                      height={28}
                      className="rounded-full object-cover"
                      style={{
                        filter: "drop-shadow(0 2px 6px rgba(0,0,0,0.35))",
                      }}
                    />
                    <span
                      className={`text-xs font-semibold ${isDark ? "text-gray-300" : "text-gray-600"}`}
                    >
                      {preferredCurrency}
                    </span>
                  </div>
                  <span
                    className={`text-sm sm:text-base font-bold ${isDark ? "text-white" : "text-gray-900"}`}
                  >
                    {portfolioLoading ? (
                      <div
                        className={`animate-pulse h-4 w-16 rounded ${isDark ? "bg-gray-700" : "bg-gray-300"}`}
                      ></div>
                    ) : showBalances ? (
                      formatBalanceDisplay(availableBalance || 0)
                    ) : (
                      "••••••"
                    )}
                  </span>
                </div>
                {/* Balance Progress bar */}
                <div className="mt-1.5">
                  <div
                    className={`h-1 rounded-full overflow-hidden ${isDark ? "bg-gray-700/50" : "bg-gray-300/50"}`}
                  >
                    <div
                      className="h-full rounded-full transition-all duration-500 ease-out"
                      style={{
                        background: "#22c55e",
                        width: `${Math.min(
                          Math.max((availableBalance / 10000) * 100, 0),
                          100,
                        )}%`,
                      }}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Traderoom Balance Card */}
            <div
              className="relative w-full p-2.5 rounded-xl transition-all duration-300 overflow-hidden"
              style={{
                background: isDark
                  ? "linear-gradient(145deg, #0f172a 0%, #1e293b 50%, #0f172a 100%)"
                  : "linear-gradient(145deg, #ffffff 0%, #f8fafc 50%, #ffffff 100%)",
                boxShadow: isDark
                  ? "inset 0 2px 4px rgba(0, 0, 0, 0.4), inset 0 -1px 0 rgba(255, 255, 255, 0.05)"
                  : "0 8px 30px -4px rgba(0, 0, 0, 0.25), 0 12px 40px -8px rgba(0, 0, 0, 0.15), inset 0 1px 0 rgba(255, 255, 255, 1), inset 0 -2px 6px rgba(0, 0, 0, 0.12), inset 3px 0 6px rgba(0, 0, 0, 0.08), inset -3px 0 6px rgba(0, 0, 0, 0.08)",
                border: isDark
                  ? "1px solid rgba(34, 197, 94, 0.2)"
                  : "1px solid rgba(0, 0, 0, 0.15)",
              }}
            >
              <div className="relative z-10">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Image
                      src={getCurrencyFlagUrl(preferredCurrency)}
                      alt={`${preferredCurrency} flag`}
                      width={28}
                      height={28}
                      className="rounded-full object-cover"
                      style={{
                        filter: "drop-shadow(0 2px 6px rgba(0,0,0,0.35))",
                      }}
                    />
                    <span
                      className={`text-xs font-semibold ${isDark ? "text-gray-300" : "text-gray-600"}`}
                    >
                      Traderoom
                    </span>
                  </div>
                  <span
                    className={`text-sm sm:text-base font-bold ${isDark ? "text-white" : "text-gray-900"}`}
                  >
                    {portfolioLoading ? (
                      <div
                        className={`animate-pulse h-4 w-16 rounded ${isDark ? "bg-gray-700" : "bg-gray-300"}`}
                      ></div>
                    ) : showBalances ? (
                      truncateCurrencyString(
                        formatAmount(traderoomBalance || 0, 2),
                        18,
                      )
                    ) : (
                      "••••••"
                    )}
                  </span>
                </div>
                {/* Traderoom Progress bar */}
                <div className="mt-1.5">
                  <div
                    className={`h-1 rounded-full overflow-hidden ${isDark ? "bg-gray-700/50" : "bg-gray-300/50"}`}
                  >
                    <div
                      className="h-full rounded-full transition-all duration-500 ease-out"
                      style={{
                        background: "#22c55e",
                        width: `${Math.min(
                          Math.max((traderoomBalance / 1000000) * 100, 0),
                          100,
                        )}%`,
                      }}
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Signal Strength Bar */}
      <SignalStrength className="mb-4" />

      {/* Pending Deposits Widget */}
      <PendingDepositsWidget />

      {/* Trading Actions */}
      <div className="grid grid-cols-4 gap-2 sm:gap-4 mb-4">
        <button
          onClick={handleBuy}
          className="bg-gradient-to-b from-green-500 via-green-600 via-40% to-green-700 shadow-[inset_0_-2px_4px_0_rgba(0,0,0,0.2),0_10px_0_0_rgb(20,83,45),0_10px_8px_-2px_rgba(0,0,0,0.5),0_15px_25px_-5px_rgba(0,0,0,0.4)] hover:shadow-[inset_0_-2px_4px_0_rgba(0,0,0,0.2),0_10px_0_0_rgba(34,197,94,0.8),0_10px_8px_-2px_rgba(34,197,94,0.6),0_25px_50px_-12px_rgba(0,0,0,0.25),0_0_50px_rgba(34,197,94,0.5)] hover:translate-y-[2px] text-white px-1 py-0.5 sm:px-2 sm:py-1 rounded-2xl font-semibold text-[9px] sm:text-[10px] transition-all flex flex-col items-center gap-0.5 sm:gap-1 hover:scale-105 active:scale-95"
        >
          <div className="bg-white/20 p-1 sm:p-1.5 rounded-full shadow-inner">
            <svg
              className="w-3 h-3 sm:w-5 sm:h-5"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M7 11l5-5m0 0l5 5m-5-5v12"
              />
            </svg>
          </div>
          Buy
        </button>

        <button
          onClick={handleSell}
          className="bg-gradient-to-b from-red-500 via-red-600 via-40% to-red-700 shadow-[inset_0_-2px_4px_0_rgba(0,0,0,0.2),0_10px_0_0_rgb(127,29,29),0_10px_8px_-2px_rgba(0,0,0,0.5),0_15px_25px_-5px_rgba(0,0,0,0.4)] hover:shadow-[inset_0_-2px_4px_0_rgba(0,0,0,0.2),0_10px_0_0_rgba(239,68,68,0.8),0_10px_8px_-2px_rgba(239,68,68,0.6),0_25px_50px_-12px_rgba(0,0,0,0.25),0_0_50px_rgba(239,68,68,0.5)] hover:translate-y-[2px] text-white px-1 py-0.5 sm:px-2 sm:py-1 rounded-2xl font-semibold text-[9px] sm:text-[10px] transition-all flex flex-col items-center gap-0.5 sm:gap-1 hover:scale-105 active:scale-95"
        >
          <div className="bg-white/20 p-1 sm:p-1.5 rounded-full shadow-inner">
            <svg
              className="w-3 h-3 sm:w-5 sm:h-5"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M17 13l-5 5m0 0l-5-5m5 5V6"
              />
            </svg>
          </div>
          Sell
        </button>

        <button
          data-tutorial="transfer-button"
          onClick={handleTransfer}
          className="bg-gradient-to-b from-purple-500 via-purple-600 via-40% to-purple-700 shadow-[inset_0_-2px_4px_0_rgba(0,0,0,0.2),0_10px_0_0_rgb(88,28,135),0_10px_8px_-2px_rgba(0,0,0,0.5),0_15px_25px_-5px_rgba(0,0,0,0.4)] hover:shadow-[inset_0_-2px_4px_0_rgba(0,0,0,0.2),0_10px_0_0_rgba(168,85,247,0.8),0_10px_8px_-2px_rgba(168,85,247,0.6),0_25px_50px_-12px_rgba(0,0,0,0.25),0_0_50px_rgba(168,85,247,0.5)] hover:translate-y-[2px] text-white px-1 py-0.5 sm:px-2 sm:py-1 rounded-2xl font-semibold text-[9px] sm:text-[10px] transition-all flex flex-col items-center gap-0.5 sm:gap-1 hover:scale-105 active:scale-95"
        >
          <div className="bg-white/20 p-1 sm:p-1.5 rounded-full shadow-inner">
            <svg
              className="w-3 h-3 sm:w-5 sm:h-5"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4"
              />
            </svg>
          </div>
          Transfer
        </button>

        <button
          onClick={handleConvert}
          className="bg-gradient-to-b from-orange-600 to-orange-800 shadow-[inset_0_-2px_4px_0_rgba(0,0,0,0.2),0_10px_0_0_rgb(124,45,18),0_10px_8px_-2px_rgba(0,0,0,0.5),0_15px_25px_-5px_rgba(0,0,0,0.4)] hover:shadow-[inset_0_-2px_4px_0_rgba(0,0,0,0.2),0_10px_0_0_rgba(251,146,60,0.8),0_10px_8px_-2px_rgba(251,146,60,0.6),0_25px_50px_-12px_rgba(0,0,0,0.25),0_0_50px_rgba(251,146,60,0.5)] hover:translate-y-[2px] text-white px-1 py-0.5 sm:px-2 sm:py-1 rounded-2xl font-semibold text-[9px] sm:text-[10px] transition-all flex flex-col items-center gap-0.5 sm:gap-1 hover:scale-105 active:scale-95"
        >
          <div className="bg-white/20 p-1 sm:p-1.5 rounded-full shadow-inner">
            <svg
              className="w-3 h-3 sm:w-5 sm:h-5"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M8 5H6a2 2 0 00-2 2v6a2 2 0 002 2h2m2-6h10m0 0l-4-4m4 4l-4 4m0 0v-5m0 5h2a2 2 0 002-2V7a2 2 0 00-2-2h-2"
              />
            </svg>
          </div>
          Swap
        </button>
      </div>

      {/* Crypto and History Toggle View */}
      <div className="grid grid-cols-1" data-tutorial="crypto-assets">
        <div
          className="rounded-2xl p-1.5 sm:p-3 transition-colors"
          style={{
            background: isDark
              ? "linear-gradient(145deg, #1e293b 0%, #0f172a 50%, #1e293b 100%)"
              : "linear-gradient(145deg, #ffffff 0%, #f8fafc 50%, #ffffff 100%)",
            boxShadow: isDark
              ? "0 0 20px rgba(59,130,246,0.3), 0 20px 50px -10px rgba(0, 0, 0, 0.7), inset 0 1px 0 rgba(255, 255, 255, 0.1)"
              : "0 8px 30px -4px rgba(0, 0, 0, 0.25), 0 12px 40px -8px rgba(0, 0, 0, 0.15), inset 0 1px 0 rgba(255, 255, 255, 1), inset 0 -2px 6px rgba(0, 0, 0, 0.12), inset 3px 0 6px rgba(0, 0, 0, 0.08), inset -3px 0 6px rgba(0, 0, 0, 0.08)",
            border: isDark
              ? "1px solid rgba(255, 255, 255, 0.08)"
              : "1px solid rgba(0, 0, 0, 0.15)",
          }}
        >
          {/* Header with Toggle and Add Button */}
          <div className="flex items-center gap-1.5 mb-4">
            {/* Crypto Tab */}
            <button
              onClick={() => setActiveView("crypto")}
              className={`flex-1 flex items-center justify-center gap-1 px-2.5 py-2 rounded-lg font-semibold transition-all text-xs ${
                activeView === "crypto"
                  ? isDark
                    ? "text-white border-b-2 border-blue-500 shadow-[0_4px_12px_-4px_rgba(59,130,246,0.6)]"
                    : "text-gray-900 border-b-2 border-blue-500 shadow-[0_4px_12px_-4px_rgba(59,130,246,0.4)]"
                  : isDark
                    ? "text-gray-400 hover:text-white hover:shadow-[0_4px_12px_-4px_rgba(59,130,246,0.4)]"
                    : "text-gray-500 hover:text-gray-900 hover:shadow-[0_4px_12px_-4px_rgba(59,130,246,0.3)]"
              }`}
            >
              <svg
                className="w-3.5 h-3.5 flex-shrink-0"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                />
              </svg>
              Crypto
            </button>

            {/* History Tab */}
            <button
              onClick={() => setActiveView("history")}
              className={`flex-1 flex items-center justify-center gap-1 px-2.5 py-2 rounded-lg font-semibold transition-all text-xs ${
                activeView === "history"
                  ? isDark
                    ? "text-white border-b-2 border-blue-500 shadow-[0_4px_12px_-4px_rgba(59,130,246,0.6)]"
                    : "text-gray-900 border-b-2 border-blue-500 shadow-[0_4px_12px_-4px_rgba(59,130,246,0.4)]"
                  : isDark
                    ? "text-gray-400 hover:text-white hover:shadow-[0_4px_12px_-4px_rgba(59,130,246,0.4)]"
                    : "text-gray-500 hover:text-gray-900 hover:shadow-[0_4px_12px_-4px_rgba(59,130,246,0.3)]"
              }`}
            >
              <svg
                className="w-3.5 h-3.5 flex-shrink-0"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
                />
              </svg>
              History
            </button>

            {/* Add Crypto Button - 3D Style */}
            <button
              onClick={handleAddCrypto}
              className="flex-1 flex items-center justify-center gap-1.5 px-2 py-2 text-white rounded-lg font-semibold transition-all text-xs active:scale-95 relative z-[50] pointer-events-auto"
              style={{
                background: "linear-gradient(145deg, #3b82f6 0%, #1d4ed8 100%)",
                boxShadow:
                  "0 3px 0 #1e40af, 0 4px 8px rgba(59, 130, 246, 0.4), inset 0 1px 0 rgba(255, 255, 255, 0.2)",
              }}
            >
              <svg
                className="w-3.5 h-3.5 flex-shrink-0"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2.5}
                  d="M12 4v16m8-8H4"
                />
              </svg>
              Add Crypto
            </button>
          </div>

          {/* Crypto View */}
          {activeView === "crypto" && (
            <div className="space-y-2 pb-4">
              {userAssets.length === 0 ? (
                <div className="text-center py-12">
                  <div
                    className={`w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-4 ${isDark ? "bg-gray-700" : "bg-gray-200"}`}
                  >
                    <svg
                      className={`w-8 h-8 ${isDark ? "text-gray-400" : "text-gray-500"}`}
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                      />
                    </svg>
                  </div>
                  <p
                    className={`mb-4 ${isDark ? "text-gray-400" : "text-gray-500"}`}
                  >
                    No crypto assets yet
                  </p>
                  <button
                    onClick={handleAddCrypto}
                    className="text-blue-500 hover:text-blue-400 font-medium"
                  >
                    Add your first crypto →
                  </button>
                </div>
              ) : (
                userAssets.map((asset) => (
                  <div
                    key={asset.symbol}
                    onClick={() => handleAssetClick(asset)}
                    className={`relative flex items-center justify-between py-2 px-2 cursor-pointer rounded-xl transition-all duration-300 hover:scale-[1.02] active:scale-[0.98] group ${isDark ? "hover:shadow-[0_12px_40px_rgba(0,0,0,0.5),0_0_20px_rgba(59,130,246,0.25),0_0_30px_rgba(59,130,246,0.4)]" : "hover:shadow-[0_12px_40px_rgba(0,0,0,0.15),0_0_20px_rgba(59,130,246,0.15),0_0_30px_rgba(59,130,246,0.2)]"}`}
                    style={{
                      background: isDark
                        ? "linear-gradient(145deg, #1e293b 0%, #0f172a 50%, #1e293b 100%)"
                        : "linear-gradient(145deg, #ffffff 0%, #f8fafc 50%, #ffffff 100%)",
                      boxShadow: isDark
                        ? "0 12px 28px -6px rgba(0, 0, 0, 0.6), 0 6px 14px -3px rgba(0, 0, 0, 0.5), inset 0 1px 0 rgba(255, 255, 255, 0.1), inset 0 -1px 0 rgba(0, 0, 0, 0.3)"
                        : "0 8px 30px -4px rgba(0, 0, 0, 0.25), 0 12px 40px -8px rgba(0, 0, 0, 0.15), inset 0 1px 0 rgba(255, 255, 255, 1), inset 0 -2px 6px rgba(0, 0, 0, 0.12), inset 3px 0 6px rgba(0, 0, 0, 0.08), inset -3px 0 6px rgba(0, 0, 0, 0.08)",
                      border: isDark
                        ? "1px solid rgba(255, 255, 255, 0.08)"
                        : "1px solid rgba(0, 0, 0, 0.15)",
                    }}
                  >
                    {/* Left side: Icon and Info */}
                    <div className="flex items-center gap-2">
                      {/* Crypto Icon Container */}
                      <div
                        className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 transition-all duration-300 relative overflow-hidden"
                        style={{
                          backgroundColor: isDark
                            ? "rgba(255,255,255,0.10)"
                            : "rgba(0,0,0,0.06)",
                          boxShadow: isDark
                            ? "0 4px 12px rgba(0,0,0,0.5)"
                            : "0 2px 8px rgba(0,0,0,0.15)",
                          filter: "drop-shadow(0 2px 6px rgba(0,0,0,0.35))",
                        }}
                      >
                        <CryptoIcon
                          symbol={asset.symbol}
                          size="md"
                          showNetwork={true}
                          className="relative z-10 scale-[1.125]"
                        />
                      </div>
                      <div className="flex flex-col gap-1">
                        <div className="flex items-center gap-1 leading-none">
                          <span
                            className={`font-bold text-sm leading-none ${isDark ? "text-white" : "text-gray-900"}`}
                          >
                            {asset.symbol}
                          </span>
                          <span
                            className={`font-medium text-[10px] px-1 py-[1px] rounded-md leading-tight border border-blue-400/30 shadow-[0_0_8px_rgba(96,165,250,0.3)] ${isDark ? "text-gray-300 bg-gray-700/50" : "text-gray-600 bg-gray-200/50"}`}
                          >
                            {asset.name}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 leading-none mt-1">
                          <span
                            className={`font-semibold text-xs leading-none ${isDark ? "text-white" : "text-gray-900"}`}
                          >
                            {formatAmount(asset.currentPrice || 0, 2)}
                          </span>
                          <span
                            className={`text-xs font-semibold leading-none ${
                              asset.change >= 0
                                ? isDark
                                  ? "text-green-400"
                                  : "text-green-600"
                                : isDark
                                  ? "text-red-400"
                                  : "text-red-600"
                            }`}
                          >
                            {asset.change >= 0 ? "+" : ""}
                            {asset.change.toFixed(2)}%
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Right side: Holdings */}
                    <div className="text-right flex flex-col gap-1">
                      <div
                        className={`font-bold text-sm leading-none ${isDark ? "text-white" : "text-gray-900"}`}
                      >
                        {formatCryptoAmount(asset.amount || 0, 16)}
                      </div>
                      <div
                        className={`font-bold text-xs leading-none mt-1 ${isDark ? "text-gray-300" : "text-gray-600"}`}
                      >
                        {truncateCurrencyString(
                          formatAmount(asset.value || 0, 2),
                          15,
                        )}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* History View */}
          {activeView === "history" && (
            <div className="space-y-3">
              {recentActivity.length === 0 ? (
                <div className="text-center py-12">
                  <div
                    className={`w-20 h-20 rounded-2xl flex items-center justify-center mx-auto mb-4 shadow-xl ${isDark ? "bg-gradient-to-br from-gray-700 to-gray-800" : "bg-gradient-to-br from-gray-200 to-gray-300"}`}
                  >
                    <svg
                      className={`w-10 h-10 ${isDark ? "text-gray-400" : "text-gray-500"}`}
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
                      />
                    </svg>
                  </div>
                  <p
                    className={`text-lg font-medium ${isDark ? "text-gray-400" : "text-gray-500"}`}
                  >
                    No transaction history yet
                  </p>
                  <p
                    className={`text-sm mt-2 ${isDark ? "text-gray-500" : "text-gray-500"}`}
                  >
                    Your transactions will appear here
                  </p>
                </div>
              ) : (
                recentActivity.map((activity) => {
                  // Format transaction type text
                  const getTransactionText = () => {
                    const assetSymbol = activity.asset?.split(" ")[0] || "";
                    const assetMetadata = getCryptoMetadata(assetSymbol);
                    const fullName = assetMetadata.name;

                    // Helper to format forex pair with slash
                    const formatPairSymbol = (sym: string) => {
                      if (sym.includes("/")) return sym;
                      if (sym.length === 6)
                        return `${sym.substring(0, 3)}/${sym.substring(3, 6)}`;
                      return sym;
                    };

                    // Check if it's a forex pair
                    const FOREX_CODES_CHECK = new Set([
                      "EUR",
                      "USD",
                      "GBP",
                      "JPY",
                      "CHF",
                      "CAD",
                      "AUD",
                      "NZD",
                      "SEK",
                      "NOK",
                      "DKK",
                      "PLN",
                      "CZK",
                      "HUF",
                      "SGD",
                      "HKD",
                      "MXN",
                      "ZAR",
                      "TRY",
                      "BRL",
                      "INR",
                      "KRW",
                      "THB",
                      "CNY",
                    ]);
                    const isForexPair = (sym: string) => {
                      if (sym.includes("/")) {
                        const [base, quote] = sym.split("/");
                        return (
                          FOREX_CODES_CHECK.has(base) &&
                          FOREX_CODES_CHECK.has(quote)
                        );
                      }
                      if (sym.length === 6 && /^[A-Z]{6}$/.test(sym)) {
                        const base = sym.substring(0, 3);
                        const quote = sym.substring(3, 6);
                        return (
                          FOREX_CODES_CHECK.has(base) &&
                          FOREX_CODES_CHECK.has(quote)
                        );
                      }
                      return false;
                    };

                    // Check for trade earned (manual profit) - show as "Closed Trade"
                    if (activity.type === "trade_earned") {
                      return `Closed Trade (${formatPairSymbol(assetSymbol)})`;
                    }
                    // For buy/sell of forex pairs, show as Closed Trade
                    if (
                      (activity.type === "buy" || activity.type === "sell") &&
                      isForexPair(assetSymbol)
                    ) {
                      return `Closed Trade (${formatPairSymbol(assetSymbol)})`;
                    }
                    if (activity.type === "buy") return `${fullName} Bought`;
                    if (activity.type === "sell") return `${fullName} Sold`;
                    if (activity.type === "transfer")
                      return `${fullName} Transferred`;
                    if (activity.type === "convert" || activity.type === "swap")
                      return `${fullName} Swapped`;
                    if (activity.type === "receive")
                      return `${fullName} Received`;
                    if (activity.type === "deposit")
                      return `Deposit ${fullName}`;
                    if (activity.type === "withdraw")
                      return `Withdraw ${fullName}`;
                    // Fallback for any other type
                    return `${String(activity.type)
                      .charAt(0)
                      .toUpperCase()}${String(activity.type).slice(
                      1,
                    )} ${fullName}`;
                  };

                  // Get transaction type icon and color
                  const getTransactionIcon = () => {
                    const assetSymbol = activity.asset?.split(" ")[0] || "";
                    const FOREX_CODES = new Set([
                      "EUR",
                      "USD",
                      "GBP",
                      "JPY",
                      "CHF",
                      "CAD",
                      "AUD",
                      "NZD",
                      "SEK",
                      "NOK",
                      "DKK",
                      "PLN",
                      "CZK",
                      "HUF",
                      "SGD",
                      "HKD",
                      "MXN",
                      "ZAR",
                      "TRY",
                      "BRL",
                      "INR",
                      "KRW",
                      "THB",
                      "CNY",
                    ]);

                    // Helper to check if it's a forex pair
                    const checkIsForexPair = (sym: string) => {
                      if (sym.includes("/")) {
                        const [base, quote] = sym.split("/");
                        return FOREX_CODES.has(base) && FOREX_CODES.has(quote);
                      }
                      if (sym.length === 6 && /^[A-Z]{6}$/.test(sym)) {
                        const base = sym.substring(0, 3);
                        const quote = sym.substring(3, 6);
                        return FOREX_CODES.has(base) && FOREX_CODES.has(quote);
                      }
                      return false;
                    };

                    // For trade_earned, or buy/sell forex pairs - show stacked pair logos side by side
                    const isClosedTrade =
                      activity.type === "trade_earned" ||
                      ((activity.type === "buy" || activity.type === "sell") &&
                        checkIsForexPair(assetSymbol));

                    if (isClosedTrade) {
                      // Parse pair - handle both "EUR/JPY" and "EURJPY" formats
                      let base = "",
                        quote = "";
                      if (assetSymbol.includes("/")) {
                        [base, quote] = assetSymbol.split("/");
                      } else if (assetSymbol.length === 6) {
                        base = assetSymbol.substring(0, 3);
                        quote = assetSymbol.substring(3, 6);
                      }

                      if (base && quote) {
                        const baseIsForex = FOREX_CODES.has(base.toUpperCase());
                        const quoteIsForex = FOREX_CODES.has(
                          quote.toUpperCase(),
                        );
                        const isWin = activity.value > 0;

                        return (
                          <div
                            className="relative flex-shrink-0"
                            style={{ width: "44px", height: "32px" }}
                          >
                            {/* Base currency - left side */}
                            <div className="absolute left-0 top-0">
                              {baseIsForex ? (
                                <Image
                                  src={getCurrencyFlagUrl(base.toUpperCase())}
                                  alt={base}
                                  width={28}
                                  height={28}
                                  className="rounded-full object-cover"
                                  style={{
                                    filter:
                                      "drop-shadow(0 2px 4px rgba(0,0,0,0.5))",
                                  }}
                                  unoptimized
                                />
                              ) : (
                                <div
                                  style={{
                                    filter:
                                      "drop-shadow(0 2px 4px rgba(0,0,0,0.5))",
                                  }}
                                >
                                  <CryptoIcon symbol={base} size="sm" />
                                </div>
                              )}
                            </div>

                            {/* Quote currency - right side, overlapping */}
                            <div className="absolute right-0 top-0">
                              {quoteIsForex ? (
                                <Image
                                  src={getCurrencyFlagUrl(quote.toUpperCase())}
                                  alt={quote}
                                  width={28}
                                  height={28}
                                  className="rounded-full object-cover"
                                  style={{
                                    filter:
                                      "drop-shadow(0 2px 4px rgba(0,0,0,0.5))",
                                  }}
                                  unoptimized
                                />
                              ) : (
                                <div
                                  style={{
                                    filter:
                                      "drop-shadow(0 2px 4px rgba(0,0,0,0.5))",
                                  }}
                                >
                                  <CryptoIcon symbol={quote} size="sm" />
                                </div>
                              )}
                            </div>

                            {/* Status indicator - centered between the two flags */}
                            <div
                              className={`absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-3 h-3 rounded-full ${isWin ? "bg-green-500" : "bg-red-500"} border-2 ${isDark ? "border-gray-800" : "border-white"}`}
                              style={{ zIndex: 10 }}
                            />
                          </div>
                        );
                      }
                    }

                    // For swap/convert transactions, show stacked logos with rotate icon
                    if (
                      (activity.type === "convert" ||
                        activity.type === "swap") &&
                      activity.fromAsset &&
                      activity.toAsset
                    ) {
                      const fromMeta = getCryptoMetadata(activity.fromAsset);
                      const toMeta = getCryptoMetadata(activity.toAsset);

                      return (
                        <div
                          className="relative flex-shrink-0"
                          style={{ width: "44px", height: "32px" }}
                        >
                          {/* From asset - left side */}
                          <div className="absolute left-0 top-0">
                            <div
                              className="w-7 h-7 flex items-center justify-center"
                              style={{
                                filter:
                                  "drop-shadow(0 2px 4px rgba(0,0,0,0.5))",
                              }}
                            >
                              <Image
                                src={fromMeta.imagePath}
                                alt={activity.fromAsset}
                                width={28}
                                height={28}
                                className="object-contain"
                                unoptimized
                              />
                            </div>
                          </div>

                          {/* To asset - right side, overlapping */}
                          <div className="absolute right-0 top-0">
                            <div
                              className="w-7 h-7 flex items-center justify-center"
                              style={{
                                filter:
                                  "drop-shadow(0 2px 4px rgba(0,0,0,0.5))",
                              }}
                            >
                              <Image
                                src={toMeta.imagePath}
                                alt={activity.toAsset}
                                width={28}
                                height={28}
                                className="object-contain"
                                unoptimized
                              />
                            </div>
                          </div>

                          {/* Swap/rotate indicator - centered between the two icons */}
                          <div
                            className={`absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-3.5 h-3.5 rounded-full ${isDark ? "bg-gray-800" : "bg-white"} border-2 border-cyan-400 flex items-center justify-center`}
                            style={{ zIndex: 10 }}
                          >
                            <RefreshCw className="w-2 h-2 text-cyan-400" />
                          </div>
                        </div>
                      );
                    }

                    // Check if it's a forex pair for other buy/sell transactions
                    // Handle forex pairs (both "EUR/JPY" and "EURJPY" formats)
                    let baseCurrency = "",
                      quoteCurrency = "";
                    if (assetSymbol.includes("/")) {
                      [baseCurrency, quoteCurrency] = assetSymbol.split("/");
                    } else if (
                      assetSymbol.length === 6 &&
                      /^[A-Z]{6}$/.test(assetSymbol)
                    ) {
                      baseCurrency = assetSymbol.substring(0, 3);
                      quoteCurrency = assetSymbol.substring(3, 6);
                    }

                    if (
                      baseCurrency &&
                      quoteCurrency &&
                      FOREX_CODES.has(baseCurrency.toUpperCase()) &&
                      FOREX_CODES.has(quoteCurrency.toUpperCase())
                    ) {
                      const isGain = activity.value > 0;
                      return (
                        <div
                          className="relative flex-shrink-0"
                          style={{ width: "44px", height: "32px" }}
                        >
                          {/* Base currency - left side */}
                          <div className="absolute left-0 top-0">
                            <Image
                              src={getCurrencyFlagUrl(
                                baseCurrency.toUpperCase(),
                              )}
                              alt={baseCurrency}
                              width={28}
                              height={28}
                              className="rounded-full object-cover"
                              style={{
                                filter:
                                  "drop-shadow(0 2px 4px rgba(0,0,0,0.5))",
                              }}
                              unoptimized
                            />
                          </div>

                          {/* Quote currency - right side, overlapping */}
                          <div className="absolute right-0 top-0">
                            <Image
                              src={getCurrencyFlagUrl(
                                quoteCurrency.toUpperCase(),
                              )}
                              alt={quoteCurrency}
                              width={28}
                              height={28}
                              className="rounded-full object-cover"
                              style={{
                                filter:
                                  "drop-shadow(0 2px 4px rgba(0,0,0,0.5))",
                              }}
                              unoptimized
                            />
                          </div>

                          {/* Status indicator - centered between the two flags */}
                          <div
                            className={`absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-3 h-3 rounded-full ${isGain ? "bg-green-500" : "bg-red-500"} border-2 ${isDark ? "border-gray-800" : "border-white"}`}
                            style={{ zIndex: 10 }}
                          />
                        </div>
                      );
                    }

                    // Show proper currency/crypto SVG icon for all assets
                    return (
                      <div
                        className="relative flex-shrink-0"
                        style={{
                          filter: "drop-shadow(0 2px 4px rgba(0,0,0,0.6))",
                        }}
                      >
                        <CryptoIcon
                          symbol={assetSymbol.toUpperCase()}
                          size="md"
                          showNetwork={false}
                        />
                      </div>
                    );
                  };

                  // Format amount - 8 decimals for crypto, 2 for fiat
                  const formatCryptoAmount = (
                    amount: number,
                    asset: string,
                  ) => {
                    // Check if this is a fiat currency
                    const fiatCurrencies = new Set([
                      "USD",
                      "EUR",
                      "GBP",
                      "BRL",
                      "JPY",
                      "CAD",
                      "AUD",
                      "CHF",
                      "INR",
                      "CNY",
                      "KRW",
                      "NGN",
                      "MXN",
                      "SGD",
                      "HKD",
                      "NOK",
                      "SEK",
                      "DKK",
                      "NZD",
                      "ZAR",
                      "RUB",
                      "TRY",
                      "PLN",
                      "THB",
                      "IDR",
                      "MYR",
                      "PHP",
                      "VND",
                    ]);

                    // Check if forex pair (contains "/" like USD/CAD, EUR/USD)
                    const isForexPair = asset?.includes("/");

                    const isFiat =
                      fiatCurrencies.has(asset?.toUpperCase() || "") ||
                      isForexPair;
                    const decimals = isFiat ? 2 : 8;

                    return amount.toLocaleString("en-US", {
                      minimumFractionDigits: decimals,
                      maximumFractionDigits: decimals,
                    });
                  };

                  // Get crypto price and calculate fiat value
                  const getCryptoPrice = () => {
                    const assetSymbol = activity.asset?.split(" ")[0];
                    return cryptoPrices[assetSymbol]?.price || 0;
                  };

                  // Check if this is a fiat currency deposit (value already in user's currency)
                  const FIAT_CURRENCIES = new Set([
                    "USD",
                    "EUR",
                    "GBP",
                    "BRL",
                    "JPY",
                    "CAD",
                    "AUD",
                    "CHF",
                    "INR",
                    "CNY",
                    "KRW",
                    "NGN",
                    "MXN",
                    "SGD",
                    "HKD",
                    "NOK",
                    "SEK",
                    "DKK",
                    "NZD",
                    "ZAR",
                    "RUB",
                    "TRY",
                    "PLN",
                    "THB",
                    "IDR",
                    "MYR",
                    "PHP",
                    "VND",
                  ]);
                  const assetSymbol =
                    activity.asset?.split(" ")[0]?.toUpperCase() || "";
                  const isFiatTransaction =
                    FIAT_CURRENCIES.has(assetSymbol) &&
                    (activity.type === "deposit" ||
                      activity.type === "withdraw" ||
                      activity.type === "receive" ||
                      activity.type === "transfer");

                  const getFiatValue = () => {
                    // For fiat deposits/receives, value is already in user's currency - don't convert
                    if (isFiatTransaction && activity.value) {
                      return activity.value;
                    }
                    // Use stored transaction value (USD at time of transaction)
                    // This ensures historical transactions show correct value, not recalculated from current price
                    if (activity.value) {
                      return convertAmount(activity.value);
                    }
                    // Fallback: calculate from current price if value not stored
                    const price = getCryptoPrice();
                    const usdValue = (activity.amount || 0) * price;
                    return convertAmount(usdValue);
                  };

                  // Format date and time
                  const formatDateTime = (timestamp: string) => {
                    try {
                      const date = new Date(timestamp);
                      const now = new Date();
                      const diffMs = now.getTime() - date.getTime();
                      const diffMins = Math.floor(diffMs / 60000);
                      const diffHours = Math.floor(diffMs / 3600000);
                      const diffDays = Math.floor(diffMs / 86400000);

                      if (diffMins < 1) return "Just now";
                      if (diffMins < 60) return `${diffMins}m ago`;
                      if (diffHours < 24) return `${diffHours}h ago`;
                      if (diffDays < 7) return `${diffDays}d ago`;

                      return date.toLocaleDateString("en-US", {
                        month: "short",
                        day: "numeric",
                      });
                    } catch {
                      return timestamp;
                    }
                  };

                  const formatDate = (timestamp: string) => {
                    try {
                      const date = new Date(timestamp);
                      return date.toLocaleDateString("en-US", {
                        year: "numeric",
                        month: "short",
                        day: "numeric",
                      });
                    } catch {
                      return timestamp;
                    }
                  };

                  const formatTime = (timestamp: string) => {
                    try {
                      const date = new Date(timestamp);
                      return date.toLocaleTimeString("en-US", {
                        hour: "2-digit",
                        minute: "2-digit",
                      });
                    } catch {
                      return "";
                    }
                  };

                  return (
                    <div
                      key={activity.id}
                      onClick={() => handleTransactionClick(activity)}
                      className={`group relative p-2 rounded-xl border cursor-pointer transition-all duration-300 backdrop-blur-sm hover:-translate-y-0.5 ${
                        isDark
                          ? "bg-gradient-to-br from-gray-800/60 to-gray-900/80 border-gray-700/60 hover:border-blue-500/50 shadow-[0_18px_48px_-8px_rgba(0,0,0,0.85),0_8px_20px_-4px_rgba(0,0,0,0.70),0_4px_10px_-2px_rgba(0,0,0,0.55)] hover:shadow-[0_22px_60px_-10px_rgba(0,0,0,0.95),0_12px_32px_-6px_rgba(59,130,246,0.4),0_6px_16px_-2px_rgba(59,130,246,0.3)]"
                          : "bg-white border-gray-200 hover:border-blue-400/60 shadow-[0_18px_48px_-8px_rgba(0,0,0,0.35),0_8px_20px_-4px_rgba(0,0,0,0.25),0_4px_10px_-2px_rgba(0,0,0,0.15)] hover:shadow-[0_22px_60px_-10px_rgba(0,0,0,0.45),0_12px_32px_-6px_rgba(59,130,246,0.25),0_6px_16px_-2px_rgba(59,130,246,0.18)]"
                      }`}
                    >
                      {/* Top section: Icon + Title/Status */}
                      <div className="flex gap-1.5 mb-2">
                        {/* Transaction Icon (Left) */}
                        <div className="flex-shrink-0">
                          {getTransactionIcon()}
                        </div>

                        {/* Content (Right) */}
                        <div className="flex-1 min-w-0">
                          {/* Title, Date and Status */}
                          <div className="flex items-start justify-between gap-1.5">
                            <div className="flex-1 min-w-0">
                              <h3
                                className={`font-semibold text-sm truncate ${isDark ? "text-white" : "text-gray-900"}`}
                              >
                                {getTransactionText()}
                              </h3>
                              <p
                                className={`text-[11px] truncate ${isDark ? "text-gray-400" : "text-gray-500"}`}
                              >
                                {formatDate(activity.timestamp)}
                              </p>
                            </div>
                            <div className="flex flex-col items-end flex-shrink-0">
                              <div
                                className={`px-1 py-[2px] rounded-md text-[9px] font-bold uppercase tracking-wider shadow-[0_2px_6px_rgba(0,0,0,0.5)] ${
                                  activity.status === "completed"
                                    ? isDark
                                      ? "bg-gradient-to-r from-gray-700 to-gray-800 text-green-400 border border-green-400 shadow-[0_2px_6px_rgba(0,0,0,0.5)] animate-pulse-glow"
                                      : "bg-green-50 text-green-600 border border-green-400"
                                    : activity.status === "pending"
                                      ? isDark
                                        ? "bg-yellow-500/20 text-yellow-400 border border-yellow-500/30"
                                        : "bg-yellow-50 text-yellow-600 border border-yellow-400/60"
                                      : isDark
                                        ? "bg-red-500/20 text-red-400 border border-red-500/30"
                                        : "bg-red-50 text-red-500 border border-red-400/60"
                                }`}
                              >
                                {activity.status}
                              </div>
                              <p
                                className={`text-[11px] mt-0.5 ${isDark ? "text-gray-400" : "text-gray-500"}`}
                              >
                                {formatTime(activity.timestamp)}
                              </p>
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Bottom Row: Amount (left edge) and Value (right) - full width */}
                      <div className="flex justify-between items-start gap-3">
                        <div className="flex flex-col">
                          <span
                            className={`text-[11px] font-medium ${isDark ? "text-gray-400" : "text-gray-500"}`}
                          >
                            Amount:
                          </span>
                          {(() => {
                            // Check if this is a closed trade (forex pair)
                            const assetSymbolAmt =
                              activity.asset?.split(" ")[0] || "";
                            const FOREX_CODES_AMT = new Set([
                              "EUR",
                              "USD",
                              "GBP",
                              "JPY",
                              "CHF",
                              "CAD",
                              "AUD",
                              "NZD",
                              "SEK",
                              "NOK",
                              "DKK",
                              "PLN",
                              "CZK",
                              "HUF",
                              "SGD",
                              "HKD",
                              "MXN",
                              "ZAR",
                              "TRY",
                              "BRL",
                              "INR",
                              "KRW",
                              "THB",
                              "CNY",
                            ]);
                            const isForexPairTradeAmt = (sym: string) => {
                              if (sym.includes("/")) {
                                const [base, quote] = sym.split("/");
                                return (
                                  FOREX_CODES_AMT.has(base) &&
                                  FOREX_CODES_AMT.has(quote)
                                );
                              }
                              if (sym.length === 6 && /^[A-Z]{6}$/.test(sym)) {
                                const base = sym.substring(0, 3);
                                const quote = sym.substring(3, 6);
                                return (
                                  FOREX_CODES_AMT.has(base) &&
                                  FOREX_CODES_AMT.has(quote)
                                );
                              }
                              return false;
                            };
                            const isClosedTradeAmt =
                              activity.type === "trade_earned" ||
                              ((activity.type === "buy" ||
                                activity.type === "sell") &&
                                isForexPairTradeAmt(assetSymbolAmt));

                            // For closed trades, use the value to determine win/loss color
                            const tradeValueAmt =
                              activity.value || activity.amount || 0;
                            const isTradeWin = tradeValueAmt > 0;

                            // Determine if this is a debit (negative) transaction
                            const isDebit =
                              activity.type === "sell" ||
                              activity.type === "transfer" ||
                              activity.type === "convert" ||
                              activity.type === "withdraw";

                            // For closed trades, color based on win/loss; otherwise based on debit/credit
                            const showRed = isClosedTradeAmt
                              ? !isTradeWin
                              : isDebit;

                            return (
                              <span
                                className={`font-semibold text-[11px] px-1.5 py-0.5 rounded-lg shadow-[0_2px_6px_rgba(0,0,0,0.5)] ${
                                  showRed
                                    ? isDark
                                      ? "bg-red-500/20 text-red-400"
                                      : "bg-red-100 text-red-500"
                                    : isDark
                                      ? "bg-green-500/20 text-green-400"
                                      : "bg-green-100 text-green-600"
                                }`}
                              >
                                {isClosedTradeAmt
                                  ? `${isTradeWin ? "+" : "-"}$${formatCryptoAmount(Math.abs(activity.amount || 0), "USD")}`
                                  : `${isDebit ? "-" : "+"}${
                                      activity.type === "trade_earned"
                                        ? formatCryptoAmount(
                                            activity.amount || 0,
                                            "USD",
                                          )
                                        : (activity.type === "convert" ||
                                              activity.type === "swap") &&
                                            activity.toAsset
                                          ? `${formatCryptoAmount(activity.amount || 0, activity.toAsset)} ${activity.toAsset}`
                                          : `${formatCryptoAmount(activity.amount || 0, activity.asset?.split(" ")[0] || "")} ${activity.asset?.split(" ")[0]}`
                                    }`}
                              </span>
                            );
                          })()}
                        </div>
                        <div className="flex flex-col items-end">
                          <span
                            className={`text-[11px] font-medium ${isDark ? "text-gray-400" : "text-gray-500"}`}
                          >
                            Value:
                          </span>
                          {(() => {
                            // Check if this is a closed trade (trade_earned or forex pair buy/sell)
                            const assetSym =
                              activity.asset?.split(" ")[0] || "";
                            const FOREX_CODES_VAL = new Set([
                              "EUR",
                              "USD",
                              "GBP",
                              "JPY",
                              "CHF",
                              "CAD",
                              "AUD",
                              "NZD",
                              "SEK",
                              "NOK",
                              "DKK",
                              "PLN",
                              "CZK",
                              "HUF",
                              "SGD",
                              "HKD",
                              "MXN",
                              "ZAR",
                              "TRY",
                              "BRL",
                              "INR",
                              "KRW",
                              "THB",
                              "CNY",
                            ]);
                            const isForexPairTrade = (sym: string) => {
                              if (sym.includes("/")) {
                                const [base, quote] = sym.split("/");
                                return (
                                  FOREX_CODES_VAL.has(base) &&
                                  FOREX_CODES_VAL.has(quote)
                                );
                              }
                              if (sym.length === 6 && /^[A-Z]{6}$/.test(sym)) {
                                const base = sym.substring(0, 3);
                                const quote = sym.substring(3, 6);
                                return (
                                  FOREX_CODES_VAL.has(base) &&
                                  FOREX_CODES_VAL.has(quote)
                                );
                              }
                              return false;
                            };
                            const isClosedTrade =
                              activity.type === "trade_earned" ||
                              ((activity.type === "buy" ||
                                activity.type === "sell") &&
                                isForexPairTrade(assetSym));

                            if (isClosedTrade) {
                              const tradeValue =
                                activity.value || activity.amount || 0;
                              const isProfit = tradeValue > 0;
                              return (
                                <span
                                  className={`font-bold text-[11px] px-1.5 py-0.5 rounded-lg shadow-[0_2px_6px_rgba(0,0,0,0.5)] ${
                                    isProfit
                                      ? isDark
                                        ? "bg-green-500/20 text-green-400"
                                        : "bg-green-100 text-green-600"
                                      : isDark
                                        ? "bg-red-500/20 text-red-400"
                                        : "bg-red-100 text-red-500"
                                  }`}
                                >
                                  {isProfit ? "+" : "-"}
                                  {truncateCurrencyString(
                                    formatAmount(Math.abs(tradeValue), 2),
                                    12,
                                  )}
                                </span>
                              );
                            }

                            // Default styling for non-trade transactions
                            return (
                              <span
                                className={`font-semibold text-[11px] px-1.5 py-0.5 rounded-lg shadow-[0_2px_6px_rgba(0,0,0,0.5)] ${isDark ? "bg-gray-800 text-gray-200" : "bg-gray-200 text-gray-800"}`}
                              >
                                {truncateCurrencyString(
                                  activity.type === "trade_earned"
                                    ? formatAmount(activity.amount || 0, 2)
                                    : isFiatTransaction &&
                                        assetSymbol === preferredCurrency
                                      ? formatCurrencyUtil(
                                          activity.amount || 0,
                                          assetSymbol,
                                          2,
                                        )
                                      : isFiatTransaction
                                        ? formatAmount(
                                            assetSymbol === "USD"
                                              ? activity.amount || 0
                                              : (activity.amount || 0) /
                                                  (exchangeRates[assetSymbol] ||
                                                    1),
                                            2,
                                          )
                                        : formatAmount(activity.value || 0, 2),
                                  12,
                                )}
                              </span>
                            );
                          })()}
                        </div>
                      </div>

                      {/* Show confirmation progress for pending deposits */}
                      {activity.status === "pending" &&
                        activity.type === "deposit" &&
                        activity.confirmations !== undefined && (
                          <div
                            className={`flex items-center gap-2 mt-3 pt-3 border-t ${isDark ? "border-gray-700/50" : "border-gray-200"}`}
                          >
                            <div
                              className={`flex-1 rounded-full h-2 overflow-hidden ${isDark ? "bg-gray-700/50" : "bg-gray-200"}`}
                            >
                              <div
                                className="bg-gradient-to-r from-blue-500 to-blue-400 h-2 rounded-full transition-all duration-500"
                                style={{
                                  width: `${Math.min(
                                    100,
                                    (activity.confirmations /
                                      (activity.maxConfirmations || 6)) *
                                      100,
                                  )}%`,
                                }}
                              ></div>
                            </div>
                            <span
                              className={`text-xs font-medium flex-shrink-0 ${isDark ? "text-gray-400" : "text-gray-500"}`}
                            >
                              {activity.confirmations}/
                              {activity.maxConfirmations || 6} confirmations
                            </span>
                          </div>
                        )}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>

      {/* Transaction Details Modal */}
      <TransactionDetailsModal
        isOpen={showTransactionDetails}
        onClose={() => setShowTransactionDetails(false)}
        transaction={selectedTransaction}
      />

      {/* Asset Details Modal */}
      <AssetDetailsModal
        isOpen={showAssetDetails}
        onClose={handleCloseAssetDetails}
        asset={selectedAsset}
        userBalance={
          portfolio?.portfolio?.balance
            ? parseFloat(portfolio.portfolio.balance.toString())
            : 0
        }
        balanceCurrency={balanceCurrency}
        allAssets={userAssets}
      />

      {/* Verification Required Modal */}
      <VerificationRequiredModal
        isOpen={showVerificationModal}
        onClose={() => setShowVerificationModal(false)}
        action={pendingAction}
        kycStatus={kycStatus}
      />

      {/* Add Crypto Modal */}
      <AddCryptoModal
        isOpen={showAddCryptoModal}
        onClose={() => setShowAddCryptoModal(false)}
        onAdd={handleAddCryptoAsset}
        onRemove={handleRemoveCryptoAsset}
        existingAssets={userAssets.map((asset) => ({
          symbol: asset.symbol,
          amount: asset.amount,
        }))}
      />

      {/* All Assets Modal */}
      <AnimatePresence>
        {showAllAssets && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4"
            onClick={() => setShowAllAssets(false)}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="bg-gray-800 rounded-2xl p-6 max-w-4xl w-full max-h-[90vh] overflow-y-auto border border-gray-700"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between mb-6">
                <h2 className="text-2xl font-bold text-white">All Assets</h2>
                <button
                  onClick={() => setShowAllAssets(false)}
                  className="text-gray-400 hover:text-white transition-colors"
                >
                  <svg
                    className="w-6 h-6"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M6 18L18 6M6 6l12 12"
                    />
                  </svg>
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {userAssets.map((asset) => (
                  <div
                    key={asset.symbol}
                    onClick={() => {
                      setShowAllAssets(false);
                      handleAssetClick(asset);
                    }}
                    className="flex items-center justify-between p-4 bg-gray-900/50 rounded-xl border border-gray-700/30 cursor-pointer hover:bg-gray-900/70 transition-colors"
                  >
                    <div className="flex items-center gap-4">
                      <CryptoIcon
                        symbol={asset.symbol}
                        size="lg"
                        showNetwork={true}
                      />
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-white">
                            {asset.symbol}
                          </span>
                          <span
                            className={`text-sm ${
                              asset.change >= 0
                                ? "text-green-400"
                                : "text-red-400"
                            }`}
                          >
                            {asset.change >= 0 ? "+" : ""}
                            {asset.change.toFixed(2)}%
                          </span>
                        </div>
                        <p className="text-gray-400 text-sm">{asset.name}</p>
                      </div>
                    </div>
                    <div className="text-right">
                      <p className="font-semibold text-white">
                        {truncateCurrencyString(
                          formatAmount(asset.value || 0, 2),
                          18,
                        )}
                      </p>
                      <p className="text-gray-400 text-sm">
                        {formatCryptoAmount(asset.amount || 0, 16)}{" "}
                        {asset.symbol}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* All Activity Modal */}
      <AnimatePresence>
        {showAllActivity && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4"
            onClick={() => setShowAllActivity(false)}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="bg-gray-800 rounded-2xl p-6 max-w-4xl w-full max-h-[90vh] overflow-y-auto border border-gray-700"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between mb-6">
                <h2 className="text-2xl font-bold text-white">
                  Transaction History
                </h2>
                <button
                  onClick={() => setShowAllActivity(false)}
                  className="text-gray-400 hover:text-white transition-colors"
                >
                  <svg
                    className="w-6 h-6"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M6 18L18 6M6 6l12 12"
                    />
                  </svg>
                </button>
              </div>

              <div className="space-y-3">
                {recentActivity.map((activity) => {
                  // Format transaction type text
                  const getTransactionText = () => {
                    if (activity.type === "buy")
                      return `${activity.asset} Bought`;
                    if (activity.type === "sell")
                      return `${activity.asset} Sold`;
                    if (activity.type === "transfer")
                      return `${activity.asset} Transferred`;
                    if (activity.type === "convert")
                      return `${activity.asset} Swapped`;
                    if (activity.type === "receive")
                      return `${activity.asset} Received`;
                    if (activity.type === "deposit")
                      return `Deposit ${activity.asset}`;
                    if (activity.type === "withdraw")
                      return `Withdraw ${activity.asset}`;
                    // Fallback for any other type
                    return `${String(activity.type)
                      .charAt(0)
                      .toUpperCase()}${String(activity.type).slice(1)} ${
                      activity.asset
                    }`;
                  };

                  // Format amount with 8 decimals for crypto, 2 for fiat/forex
                  const formatCryptoAmount = (
                    amount: number,
                    asset: string,
                  ) => {
                    if (
                      activity.type === "deposit" ||
                      activity.type === "withdraw" ||
                      activity.type === "receive"
                    ) {
                      return formatAmount(amount, 2);
                    }
                    // Check if forex pair (contains "/" like USD/CAD, EUR/USD)
                    const isForexPair = asset?.includes("/");
                    if (isForexPair) {
                      return `${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${asset}`;
                    }
                    return `${amount.toFixed(8)} ${asset}`;
                  };

                  // Format date and time
                  const formatDateTime = (timestamp: string) => {
                    try {
                      const date = new Date(timestamp);
                      const dateStr = date.toISOString().split("T")[0]; // YYYY-MM-DD
                      const timeStr = date.toTimeString().split(" ")[0]; // HH:MM:SS
                      return `${dateStr} ${timeStr}`;
                    } catch {
                      return timestamp;
                    }
                  };

                  return (
                    <div
                      key={activity.id}
                      onClick={() => {
                        setShowAllActivity(false);
                        handleTransactionClick(activity);
                      }}
                      className="flex items-center gap-4 p-4 bg-gray-900/30 rounded-lg border border-gray-700/20 hover:bg-gray-800/50 cursor-pointer transition-all duration-200 hover:border-orange-500/30"
                    >
                      <CryptoIcon symbol={activity.asset} size="lg" />
                      <div className="flex-1">
                        <div className="flex items-center justify-between">
                          <span className="font-medium text-white">
                            {getTransactionText()}
                          </span>
                          <span
                            className={`px-2 py-1 rounded-lg text-xs ${
                              activity.status === "completed"
                                ? "bg-green-900/30 text-green-400"
                                : activity.status === "pending"
                                  ? "bg-orange-900/30 text-orange-400"
                                  : "bg-red-900/30 text-red-400"
                            }`}
                          >
                            {activity.status}
                          </span>
                        </div>
                        <div className="flex items-center justify-between mt-1">
                          <span className="text-gray-400 text-sm">
                            {formatCryptoAmount(
                              activity.amount,
                              activity.asset,
                            )}{" "}
                            (${formatAmount(activity.value || 0, 2)})
                          </span>
                          <span className="text-gray-500 text-xs">
                            {formatDateTime(activity.timestamp)}
                          </span>
                        </div>

                        {/* Show confirmation progress for pending deposits */}
                        {activity.status === "pending" &&
                          activity.type === "deposit" &&
                          activity.confirmations !== undefined && (
                            <div className="mt-2 flex items-center gap-2">
                              <div className="flex-1 bg-gray-700 rounded-full h-1.5">
                                <div
                                  className="bg-orange-500 h-1.5 rounded-full transition-all duration-500"
                                  style={{
                                    width: `${Math.min(
                                      100,
                                      (activity.confirmations /
                                        (activity.maxConfirmations || 6)) *
                                        100,
                                    )}%`,
                                  }}
                                ></div>
                              </div>
                              <span className="text-xs text-gray-400">
                                {activity.confirmations}/
                                {activity.maxConfirmations || 6}
                              </span>
                            </div>
                          )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// Main Dashboard component with real-time crypto prices
export default function DashboardPage() {
  return (
    <CryptoMarketProvider>
      <Suspense fallback={<DashboardLoadingFallback />}>
        <DashboardContent />
      </Suspense>
    </CryptoMarketProvider>
  );
}

// Loading fallback for Suspense boundary
function DashboardLoadingFallback() {
  return (
    <div className="flex items-center justify-center min-h-screen">
      <div className="text-center">
        <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-orange-500 mx-auto mb-4"></div>
        <p className="text-gray-400">Loading dashboard...</p>
      </div>
    </div>
  );
}
