// Hungarian UI dictionary (staff/admin are Hungarian-only; guest also has en.ts later).
export const hu = {
  app: {
    name: "GastroFlow",
    description: "Rendelésfelvétel, konyhai kijelző és fizetési segéd vendéglátóhelyeknek.",
  },
} as const;

export type HuDictionary = typeof hu;
