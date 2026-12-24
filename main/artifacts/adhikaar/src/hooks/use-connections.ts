import { useQuery } from "@tanstack/react-query";

interface Connection {
  id: number;
  status: string;
  messagingPaused?: boolean;
  note: string | null;
  otherUser: { id: number; name: string };
}

export function useConnections(userId: number | undefined) {
  return useQuery<Connection[]>({
    queryKey: ["connections", userId],
    enabled: userId !== undefined,
    refetchInterval: 20_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/connections", { credentials: "include", signal });
      if (!response.ok) throw new Error("Connections could not be loaded.");
      return response.json();
    },
  });
}
