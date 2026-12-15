/**
 * Starting menu of a sandbox tenant from the "Új étterem létrehozása" wizard:
 * four categories with two simple items each (no modifiers), so the guest
 * menu, KDS routing (kitchen / bar) and coursing all work out of the box.
 */
import type { CategorySeed } from "./korzo-seed";

export const SANDBOX_TTL_HOURS = 24;
export const SANDBOX_GLOBAL_CAP = 25;

export const SANDBOX_MENU: CategorySeed[] = [
  {
    key: "starters",
    hu: "Előételek",
    en: "Starters",
    station: "kitchen",
    course: "starter",
    items: [
      {
        key: "goulash",
        hu: "Gulyásleves",
        en: "Goulash soup",
        descHu: "Marhahúsos gulyás csipetkével.",
        descEn: "Beef goulash with pinched noodles.",
        price: 3290,
        vat: 5,
        allergens: ["gluten", "eggs", "celery"],
      },
      {
        key: "vegetable-soup",
        hu: "Zöldségleves",
        en: "Vegetable soup",
        descHu: "Szezonális zöldségekből, házi tésztával.",
        descEn: "Seasonal vegetables with homemade noodles.",
        price: 2490,
        vat: 5,
        allergens: ["gluten", "eggs", "celery"],
      },
    ],
  },
  {
    key: "mains",
    hu: "Főételek",
    en: "Main courses",
    station: "kitchen",
    course: "main",
    items: [
      {
        key: "chicken-paprikash",
        hu: "Csirkepaprikás galuskával",
        en: "Chicken paprikash with dumplings",
        descHu: "Csirkecomb paprikás tejfölös mártásban.",
        descEn: "Chicken thigh in paprika sour cream sauce.",
        price: 5490,
        vat: 5,
        allergens: ["gluten", "eggs", "milk"],
      },
      {
        key: "fried-cheese",
        hu: "Rántott sajt hasábburgonyával",
        en: "Fried cheese with French fries",
        descHu: "Trappista sajt, tartármártással.",
        descEn: "Breaded cheese with tartar sauce.",
        price: 4290,
        vat: 5,
        allergens: ["gluten", "eggs", "milk", "mustard"],
      },
    ],
  },
  {
    key: "desserts",
    hu: "Desszertek",
    en: "Desserts",
    station: "kitchen",
    course: "dessert",
    items: [
      {
        key: "somloi",
        hu: "Somlói galuska",
        en: "Somló sponge trifle",
        descHu: "Piskóta, vaníliakrém, csokoládéöntet, tejszínhab.",
        descEn: "Sponge cake, vanilla cream, chocolate sauce, whipped cream.",
        price: 2490,
        vat: 5,
        allergens: ["gluten", "eggs", "milk", "nuts"],
      },
      {
        key: "curd-pancake",
        hu: "Túrós palacsinta",
        en: "Sweet curd pancake",
        descHu: "Két palacsinta vaníliás túrókrémmel.",
        descEn: "Two pancakes with vanilla curd cream.",
        price: 2190,
        vat: 5,
        allergens: ["gluten", "eggs", "milk"],
      },
    ],
  },
  {
    key: "drinks",
    hu: "Italok",
    en: "Drinks",
    station: "bar",
    course: "drink",
    items: [
      {
        key: "lemonade",
        hu: "Házi limonádé 0,4 l",
        en: "Homemade lemonade 0.4 l",
        descHu: "Frissen facsart citrom szódával.",
        descEn: "Freshly squeezed lemon topped with soda.",
        price: 1490,
        vat: 5,
        allergens: [],
      },
      {
        key: "draught-lager",
        hu: "Csapolt világos sör 0,5 l",
        en: "Draught lager 0.5 l",
        descHu: "Magyar kézműves láger.",
        descEn: "Hungarian craft lager.",
        price: 1690,
        vat: 27,
        allergens: ["gluten"],
      },
    ],
  },
];
