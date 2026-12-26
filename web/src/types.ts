export type ViewTab = 'home' | 'upload' | 'result';

export type OutcomeType =
  | 'PASS_PRECHECK'
  | 'NEEDS_FIX'
  | 'OUT_OF_SCOPE_OR_UNVERIFIED'
  | 'NEEDS_REUPLOAD';

export type CheckTone = 'success' | 'error' | 'warning' | 'info';

export interface CheckItem {
  id: string;
  tone: CheckTone;
  title: string;
  detail: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citation?: string;
}

export interface ProcedureRule {
  procedure_code: string;
  procedure_name: string;
  category: string;
  frequency: string;
  is_mvp_supported: boolean;
  requires_ekyc: boolean;
  source: {
    legal_basis: string;
    source_url: string;
  };
  receiving_agency: {
    name: string;
    non_territorial: boolean;
    notes: string;
  };
  required_documents: {
    doc_type: string;
    label: string;
    mandatory: boolean;
    accept_copy: boolean;
  }[];
  manual_verification_notes: string[];
}

export interface VerificationResult {
  sessionId: string;
  caseCode: string;
  checkedDate: string;
  userName: string;
  procedureCode: string;
  procedureTitle: string;
  outcome: OutcomeType;
  badgeText: string;
  subtitle: string;
  advice: string;
  avgConfidence: number;
  checks: CheckItem[];
  receivingAgency: string;
  legalBasis: string;
  sourceUrl: string;
  questionsForOfficer: string[];
  dataMode: 'supabase' | 'api' | 'demo';
}
