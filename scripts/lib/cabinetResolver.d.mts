export interface CabinetResolverEntry {
  id?: number | null;
  masterCode: string;
  description?: string | null;
  category?: string | null;
}

export interface CabinetResolverInput {
  cabinets?: Array<CabinetResolverEntry | string>;
  cabinetAliases?: Array<{ cabinetId?: number | null; alias?: string | null; masterCode?: string | null }>;
  masterAliases?: Array<{ aliasCode?: string | null; masterCode?: string | null; conflictStatus?: string | null }>;
  equivalences?: Array<{ codeA?: string | null; codeB?: string | null; isActive?: boolean | null }>;
}

export interface ResolvedCabinetCode {
  codeKey: string;
  masterCode: string;
  description: string | null;
  category: string | null;
  cabinetId: number | null;
  inputCode: string;
  resolved: boolean;
}

export interface CabinetResolver {
  resolve(code: string | null | undefined): ResolvedCabinetCode | null;
  resolveCode(code: string | null | undefined): string;
  resolveKey(code: string | null | undefined): string;
  has(code: string | null | undefined): boolean;
}

export function normalizeCabinetCode(code: string | null | undefined): string;
export function cabinetCodeKey(code: string | null | undefined): string;
export function createCabinetResolver(input?: CabinetResolverInput): CabinetResolver;
export function resolveCabinetCode(code: string | null | undefined, resolver?: CabinetResolver | null): string;

