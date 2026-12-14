// Hungarian UI dictionary (staff/admin are Hungarian-only; guest also has en.ts later).
export const hu = {
  app: {
    name: "GastroFlow",
    description: "Rendelésfelvétel, konyhai kijelző és fizetési segéd vendéglátóhelyeknek.",
  },
  notFound: {
    title: "Az oldal nem található.",
    body: "Ellenőrizd a címet, vagy kérd a személyzet segítségét.",
  },
  roles: {
    admin: "Adminisztrátor",
    waiter: "Pincér",
    kitchen: "Konyha",
    bar: "Bár",
  },
  staffLogin: {
    pageTitle: "Személyzeti belépés",
    prompt: "Add meg a 4 jegyű PIN-kódodat.",
    pinLabel: "PIN-kód",
    digitsEntered: (count: number) => `${count} / 4 számjegy megadva`,
    backspace: "Utolsó számjegy törlése",
    clear: "Törlés",
    submitting: "Ellenőrzés…",
    invalidPin: "Hibás PIN.",
    rateLimited: (minutes: number) => `Túl sok próbálkozás. Próbáld újra ${minutes} perc múlva.`,
    restaurantNotFound: "Az étterem nem található.",
    unexpected: "Hiba történt a belépés közben. Próbáld újra.",
  },
  staffShell: {
    signedInAs: "Bejelentkezve",
    restaurant: "Étterem",
    role: "Szerepkör",
    logout: "Kijelentkezés",
    surfaces: "Felületek",
    placeholder: {
      admin: "Az adminisztrációs felület a következő fázisokban készül el.",
      waiter: "Az asztaltérkép és a rendelésfelvétel a következő fázisokban készül el.",
      kitchen: "A konyhai kijelző a következő fázisokban készül el.",
      bar: "A pultos kijelző a következő fázisokban készül el.",
    },
  },
  staffErrors: {
    GF_PIN_FORMAT: "A PIN-kód pontosan 4 számjegyből álljon.",
    GF_PIN_TRIVIAL: "Ez a PIN-kód túl könnyen kitalálható. Válassz másikat.",
    GF_PIN_TAKEN: "Ezt a PIN-kódot már használja egy másik munkatárs.",
    GF_NOT_FOUND: "A munkatárs nem található.",
  },
  guestTable: {
    tableFallback: (number: number) => `Asztal ${number}`,
    menuSoon: "Az étlap hamarosan itt jelenik meg.",
  },
} as const;

export type HuDictionary = typeof hu;
