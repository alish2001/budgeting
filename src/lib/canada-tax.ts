/**
 * What comes off a Canadian salary over a year: income tax, CPP/QPP, EI and
 * QPIP, with the basic credits everyone gets. An estimate for planning, not a
 * tax return.
 *
 * Figures: CRA T4127 (124th edition, January 2027) and Revenu Québec's 2027
 * parameters. Everything that changes each January is in the tables below;
 * update TAX_YEAR with them.
 */
export const TAX_YEAR = 2027;

/** Income above each threshold is taxed at that rate. */
type Brackets = [threshold: number, rate: number][];

interface Region {
  name: string;
  /** Basic personal amount. */
  basic: number;
  brackets: Brackets;
}

const FEDERAL = {
  brackets: [[0, 0.14], [60_044, 0.205], [120_088, 0.26], [186_157, 0.29], [265_203, 0.33]] as Brackets,
  // The basic amount shrinks between the last two thresholds.
  basicMax: 16_879,
  basicMin: 15_214,
  employmentAmount: 1_540,
  /** Quebec collects its own tax, so residents pay this much less federally. */
  quebecAbatement: 0.165,
};

const PENSION = {
  exemption: 3_500,
  ceiling: 76_700,
  secondCeiling: 87_400,
  secondRate: 0.04,
  /** The base part earns a credit; the enhanced part is a deduction. */
  cppBase: 0.0475,
  qppBase: 0.053,
  enhanced: 0.01,
};

const EI = { ceiling: 70_800, rate: 0.0164, quebecRate: 0.0129 };
const QPIP = { ceiling: 106_000, rate: 0.0043 };
const QUEBEC_WORKERS = { rate: 0.06, max: 1_495 };

/** This year's most anyone can add to an RRSP, before unused room. */
export const RRSP_LIMIT = 35_390;
export const RRSP_SHARE_OF_INCOME = 0.18;

/** Half of a capital gain is taxed (CRA, line 12700). */
export const TAXED_SHARE_OF_GAIN = 0.5;
/**
 * What's taxed of a gain on employee stock options, after the deduction that most
 * qualify for (CRA: 110(1)(d) and (d.1); Revenu Québec: line 297, generally 25%).
 */
export const TAXED_SHARE_OF_OPTIONS = { federal: 0.5, regional: 0.5, quebec: 0.75 };

export const REGIONS = {
  AB: { name: "Alberta", basic: 23_225, brackets: [[0, 0.08], [62_424, 0.1], [157_344, 0.12], [188_813, 0.13], [251_750, 0.14], [377_625, 0.15]] },
  BC: { name: "British Columbia", basic: 13_216, brackets: [[0, 0.056], [50_363, 0.077], [100_728, 0.105], [115_648, 0.1229], [140_430, 0.147], [190_405, 0.168], [265_545, 0.205]] },
  MB: { name: "Manitoba", basic: 15_780, brackets: [[0, 0.108], [47_000, 0.1275], [100_000, 0.174]] },
  NB: { name: "New Brunswick", basic: 14_019, brackets: [[0, 0.094], [53_693, 0.14], [107_388, 0.16], [198_902, 0.195]] },
  NL: { name: "Newfoundland and Labrador", basic: 15_495, brackets: [[0, 0.087], [46_152, 0.145], [92_303, 0.158], [164_792, 0.178], [230_710, 0.198], [294_734, 0.208], [589_469, 0.213], [1_178_938, 0.218]] },
  NS: { name: "Nova Scotia", basic: 12_350, brackets: [[0, 0.0879], [32_080, 0.1495], [64_160, 0.1667], [100_827, 0.175], [162_624, 0.21]] },
  NT: { name: "Northwest Territories", basic: 18_672, brackets: [[0, 0.059], [54_381, 0.086], [108_765, 0.122], [176_827, 0.1405]] },
  NU: { name: "Nunavut", basic: 20_170, brackets: [[0, 0.04], [57_252, 0.07], [114_503, 0.09], [186_156, 0.115]] },
  ON: { name: "Ontario", basic: 13_261, brackets: [[0, 0.0505], [55_023, 0.0915], [110_049, 0.1116], [150_000, 0.1216], [220_000, 0.1316]] },
  PE: { name: "Prince Edward Island", basic: 15_000, brackets: [[0, 0.095], [33_928, 0.1347], [65_820, 0.166], [106_890, 0.1762], [142_520, 0.19], [200_000, 0.2]] },
  QC: { name: "Quebec", basic: 19_549, brackets: [[0, 0.14], [56_055, 0.19], [112_105, 0.24], [136_410, 0.2575]] },
  SK: { name: "Saskatchewan", basic: 21_411, brackets: [[0, 0.105], [55_950, 0.125], [159_856, 0.145]] },
  YT: { name: "Yukon", basic: 16_879, brackets: [[0, 0.064], [60_044, 0.09], [120_088, 0.109], [186_157, 0.128], [500_000, 0.15]] },
} satisfies Record<string, Region>;

export type RegionCode = keyof typeof REGIONS;

export function isRegionCode(value: unknown): value is RegionCode {
  return typeof value === "string" && Object.hasOwn(REGIONS, value);
}

function applyBrackets(income: number, brackets: Brackets): number {
  return brackets.reduce((tax, [from, rate], index) => {
    const to = brackets[index + 1]?.[0] ?? Infinity;
    return tax + Math.max(0, Math.min(income, to) - from) * rate;
  }, 0);
}

/** Falls in a straight line from `high` to `low` between two incomes. */
function taper(income: number, from: number, to: number, high: number, low: number): number {
  const share = Math.min(1, Math.max(0, (income - from) / (to - from)));
  return high - (high - low) * share;
}

function ontarioHealthPremium(income: number): number {
  if (income <= 20_000) return 0;
  if (income <= 36_000) return Math.min(300, 0.06 * (income - 20_000));
  if (income <= 48_000) return Math.min(450, 300 + 0.06 * (income - 36_000));
  if (income <= 72_000) return Math.min(600, 450 + 0.25 * (income - 48_000));
  if (income <= 200_000) return Math.min(750, 600 + 0.25 * (income - 72_000));
  return Math.min(900, 750 + 0.25 * (income - 200_000));
}

export interface SalaryInput {
  /** Yearly pay before anything comes off. */
  gross: number;
  region: RegionCode;
  /** Yearly RRSP contributions taken from pay. */
  ownRrsp?: number;
  /** Yearly RRSP contributions the employer adds on top. */
  employerRrsp?: number;
  /** Taxable income besides pay, such as half of a capital gain. No CPP or EI on it. */
  otherTaxable?: { federal: number; regional: number };
}

export interface SalaryBreakdown {
  federalTax: number;
  regionalTax: number;
  /** CPP, or QPP in Quebec. */
  pension: number;
  /** EI, plus QPIP in Quebec. */
  insurance: number;
  /** What reaches a bank account over the year. Tax on `otherTaxable` comes off too. */
  takeHome: number;
}

export function calculateSalary({
  gross,
  region,
  ownRrsp = 0,
  employerRrsp = 0,
  otherTaxable = { federal: 0, regional: 0 },
}: SalaryInput): SalaryBreakdown {
  const isQuebec = region === "QC";
  // An employer's RRSP money is pay as far as CPP, EI and tax are concerned;
  // it's then deductible like any other contribution.
  const earnings = gross + employerRrsp;

  const pensionable = Math.max(0, Math.min(earnings, PENSION.ceiling) - PENSION.exemption);
  const basePension = pensionable * (isQuebec ? PENSION.qppBase : PENSION.cppBase);
  const enhancedPension =
    pensionable * PENSION.enhanced +
    Math.max(0, Math.min(earnings, PENSION.secondCeiling) - PENSION.ceiling) * PENSION.secondRate;
  const ei = Math.min(earnings, EI.ceiling) * (isQuebec ? EI.quebecRate : EI.rate);
  const qpip = isQuebec ? Math.min(earnings, QPIP.ceiling) * QPIP.rate : 0;

  const taxablePay = Math.max(0, earnings - ownRrsp - employerRrsp - enhancedPension);
  const taxable = taxablePay + otherTaxable.federal;
  const contributions = basePension + ei + qpip;
  const employmentAmount = Math.min(earnings, FEDERAL.employmentAmount);

  const federalBasic = taper(
    taxable,
    FEDERAL.brackets[3][0],
    FEDERAL.brackets[4][0],
    FEDERAL.basicMax,
    FEDERAL.basicMin,
  );
  const federalCredits =
    (federalBasic + employmentAmount + contributions) * FEDERAL.brackets[0][1];
  const federalTax =
    Math.max(0, applyBrackets(taxable, FEDERAL.brackets) - federalCredits) *
    (isQuebec ? 1 - FEDERAL.quebecAbatement : 1);

  const regionalTax = calculateRegionalTax(region, {
    taxable: taxablePay + otherTaxable.regional,
    earnings,
    contributions,
    employmentAmount,
    federalBasic,
  });

  const pension = basePension + enhancedPension;
  const insurance = ei + qpip;
  return {
    federalTax,
    regionalTax,
    pension,
    insurance,
    takeHome: gross - ownRrsp - federalTax - regionalTax - pension - insurance,
  };
}

function calculateRegionalTax(
  region: RegionCode,
  amounts: {
    taxable: number;
    earnings: number;
    contributions: number;
    employmentAmount: number;
    federalBasic: number;
  },
): number {
  const { taxable, earnings, contributions, employmentAmount, federalBasic } = amounts;
  const { brackets, basic }: Region = REGIONS[region];
  const creditRate = brackets[0][1];
  const taxAfter = (credits: number, income = taxable) =>
    Math.max(0, applyBrackets(income, brackets) - credits * creditRate);

  switch (region) {
    case "ON": {
      const tax = taxAfter(basic + contributions);
      const surtax = 0.2 * Math.max(0, tax - 5_940) + 0.36 * Math.max(0, tax - 7_603);
      const reduction = Math.max(0, 2 * 306 - (tax + surtax));
      return Math.max(0, tax + surtax - reduction) + ontarioHealthPremium(taxable);
    }
    case "BC":
      return Math.max(0, taxAfter(basic + contributions) - taper(taxable, 25_570, 44_952, 690, 0));
    case "MB":
      return taxAfter(taper(taxable, 200_000, 400_000, basic, 0) + contributions);
    case "YT":
      return taxAfter(federalBasic + contributions + employmentAmount);
    case "QC":
      // No credit for QPP, EI or QPIP: Quebec's basic amount already covers them.
      return taxAfter(
        basic,
        taxable - Math.min(QUEBEC_WORKERS.max, earnings * QUEBEC_WORKERS.rate),
      );
    default:
      return taxAfter(basic + contributions);
  }
}
