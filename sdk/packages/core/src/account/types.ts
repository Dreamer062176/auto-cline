export interface ClineAccountOrganization {
	active: boolean;
	memberId: string;
	name: string;
	organizationId: string;
	roles: Array<"admin" | "member" | "owner">;
}

export interface ClineAccountUser {
	id: string;
	email: string;
	displayName: string;
	photoUrl: string;
	createdAt: string;
	updatedAt: string;
	organizations: ClineAccountOrganization[];
	/** Web app path where the user manages data use and Cline Bench preferences. */
	dataPrivacyPath?: string;
}

export interface UserRemoteConfigOrganization {
	organizationId: string;
	name: string;
}

export interface UserRemoteConfigResponse {
	organizationId: string;
	value: string;
	enabled: boolean;
	organizations?: UserRemoteConfigOrganization[];
}

export interface ClineAccountBalance {
	balance: number;
	userId: string;
	/** Server-side soft failure: the balance could not be read, show
	 * "unavailable" instead of $0.00 (per-key wallet degraded mode). */
	degraded?: boolean;
	reason?: string;
	asOf?: string;
}

/** Degradation envelope carried alongside usage lists so an empty-but-unavailable
 * list is not rendered as "no usage" (#10). */
export interface ClineAccountDegradationMeta {
	degraded?: boolean;
	reason?: string;
	asOf?: string;
}

export interface ClineAccountUsageTransactionsResult
	extends ClineAccountDegradationMeta {
	items: ClineAccountUsageTransaction[];
}

export interface ClineAccountOrganizationUsageTransactionsResult
	extends ClineAccountDegradationMeta {
	items: ClineAccountOrganizationUsageTransaction[];
}

export interface ClineAccountUsageTransaction {
	aiInferenceProviderName: string;
	aiModelName: string;
	aiModelTypeName: string;
	completionTokens: number;
	costUsd: number;
	createdAt: string;
	creditsUsed: number;
	generationId: string;
	id: string;
	metadata: {
		additionalProp1: string;
		additionalProp2: string;
		additionalProp3: string;
	};
	operation?: string;
	organizationId: string;
	promptTokens: number;
	totalTokens: number;
	userId: string;
}

export interface ClineAccountPaymentTransaction {
	paidAt: string;
	creatorId: string;
	amountCents: number;
	credits: number;
}

export interface ClineOrganization {
	createdAt: string;
	defaultRemoteConfig?: string;
	deletedAt?: string;
	externalOrganizationId?: string;
	id: string;
	memberCount?: number;
	name: string;
	remoteConfigEnabled: boolean;
	updatedAt: string;
}

export interface ClineAccountOrganizationBalance {
	balance: number;
	organizationId: string;
	degraded?: boolean;
	reason?: string;
	asOf?: string;
}

export interface FeaturebaseTokenResponse {
	featurebaseJwt: string;
}

export interface ClineSubscriptionPlan {
	displayName?: string;
	features?: {
		included?: string[];
		[key: string]: unknown;
	};
	id?: string;
	interval?: string;
	name?: string;
	pricePerSeatCents?: number;
	type?: string;
	[key: string]: unknown;
}

export interface UserCurrentPlan {
	cancelAt?: string;
	canceledAt?: string;
	currentPeriodEnd?: string;
	currentPeriodStart?: string;
	plan?: ClineSubscriptionPlan | null;
	planHistoryId?: string;
	subscriptionId?: string;
	userId?: string;
	[key: string]: unknown;
}

export interface ClineAccountOrganizationUsageTransaction {
	aiInferenceProviderName: string;
	aiModelName: string;
	aiModelTypeName: string;
	completionTokens: number;
	costUsd: number;
	createdAt: string;
	creditsUsed: number;
	generationId: string;
	id: string;
	memberDisplayName: string;
	memberEmail: string;
	metadata: {
		additionalProp1: string;
		additionalProp2: string;
		additionalProp3: string;
	};
	operation?: string;
	organizationId: string;
	promptTokens: number;
	totalTokens: number;
	userId: string;
}
