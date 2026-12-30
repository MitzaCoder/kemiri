// Generated — do not edit.
package io.github.mitzacoder.kemiri.data

import io.github.mitzacoder.kemiri.protocol.*
import kotlinx.serialization.json.*

suspend fun HarnessClient.request(value: AnswersCopyFromTaskRequest, explicitNulls: Set<String> = emptySet()): AnswersCopyFromTaskResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(AnswersCopyFromTaskRequest.serializer(), value).jsonObject, explicitNulls), AnswersCopyFromTaskResponse.serializer()
)

suspend fun HarnessClient.request(value: AnswersListRequest, explicitNulls: Set<String> = emptySet()): AnswersListResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(AnswersListRequest.serializer(), value).jsonObject, explicitNulls), AnswersListResponse.serializer()
)

suspend fun HarnessClient.request(value: AnswersGetRequest, explicitNulls: Set<String> = emptySet()): AnswersGetResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(AnswersGetRequest.serializer(), value).jsonObject, explicitNulls), AnswersGetResponse.serializer()
)

suspend fun HarnessClient.request(value: AnswersUpdateRequest, explicitNulls: Set<String> = emptySet()): AnswersUpdateResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(AnswersUpdateRequest.serializer(), value).jsonObject, explicitNulls), AnswersUpdateResponse.serializer()
)

suspend fun HarnessClient.request(value: AnswersSetReadRequest, explicitNulls: Set<String> = emptySet()): AnswersSetReadResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(AnswersSetReadRequest.serializer(), value).jsonObject, explicitNulls), AnswersSetReadResponse.serializer()
)

suspend fun HarnessClient.request(value: AnswersDeleteRequest, explicitNulls: Set<String> = emptySet()): AnswersDeleteResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(AnswersDeleteRequest.serializer(), value).jsonObject, explicitNulls), AnswersDeleteResponse.serializer()
)

suspend fun HarnessClient.request(value: AnswersAskRequest, explicitNulls: Set<String> = emptySet()): AnswersAskResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(AnswersAskRequest.serializer(), value).jsonObject, explicitNulls), AnswersAskResponse.serializer()
)

suspend fun HarnessClient.request(value: AnswersTurnIntoTaskRequest, explicitNulls: Set<String> = emptySet()): AnswersTurnIntoTaskResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(AnswersTurnIntoTaskRequest.serializer(), value).jsonObject, explicitNulls), AnswersTurnIntoTaskResponse.serializer()
)

suspend fun HarnessClient.request(value: SkillsMarketplaceRequest, explicitNulls: Set<String> = emptySet()): SkillsMarketplaceResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(SkillsMarketplaceRequest.serializer(), value).jsonObject, explicitNulls), SkillsMarketplaceResponse.serializer()
)

suspend fun HarnessClient.request(value: UserSettingsGetRequest, explicitNulls: Set<String> = emptySet()): UserSettingsGetResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(UserSettingsGetRequest.serializer(), value).jsonObject, explicitNulls), UserSettingsGetResponse.serializer()
)

suspend fun HarnessClient.request(value: UserSettingsSetRequest, explicitNulls: Set<String> = emptySet()): UserSettingsSetResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(UserSettingsSetRequest.serializer(), value).jsonObject, explicitNulls), UserSettingsSetResponse.serializer()
)

suspend fun HarnessClient.request(value: SkillsProjectGetRequest, explicitNulls: Set<String> = emptySet()): SkillsProjectGetResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(SkillsProjectGetRequest.serializer(), value).jsonObject, explicitNulls), SkillsProjectGetResponse.serializer()
)

suspend fun HarnessClient.request(value: SkillsProjectSetRequest, explicitNulls: Set<String> = emptySet()): SkillsProjectSetResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(SkillsProjectSetRequest.serializer(), value).jsonObject, explicitNulls), SkillsProjectSetResponse.serializer()
)

suspend fun HarnessClient.request(value: SkillsProjectTextRequest, explicitNulls: Set<String> = emptySet()): SkillsProjectTextResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(SkillsProjectTextRequest.serializer(), value).jsonObject, explicitNulls), SkillsProjectTextResponse.serializer()
)

suspend fun HarnessClient.request(value: McpOAuthStartRequest, explicitNulls: Set<String> = emptySet()): McpOAuthStartResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(McpOAuthStartRequest.serializer(), value).jsonObject, explicitNulls), McpOAuthStartResponse.serializer()
)

suspend fun HarnessClient.request(value: McpOAuthCompleteRequest, explicitNulls: Set<String> = emptySet()): McpOAuthCompleteResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(McpOAuthCompleteRequest.serializer(), value).jsonObject, explicitNulls), McpOAuthCompleteResponse.serializer()
)

suspend fun HarnessClient.request(value: McpOAuthCancelRequest, explicitNulls: Set<String> = emptySet()): McpOAuthCancelResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(McpOAuthCancelRequest.serializer(), value).jsonObject, explicitNulls), McpOAuthCancelResponse.serializer()
)

suspend fun HarnessClient.request(value: NotificationsRegisterRelayRequest, explicitNulls: Set<String> = emptySet()): NotificationsRegisterRelayResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(NotificationsRegisterRelayRequest.serializer(), value).jsonObject, explicitNulls), NotificationsRegisterRelayResponse.serializer()
)

suspend fun HarnessClient.request(value: NotificationsConfirmRelayRequest, explicitNulls: Set<String> = emptySet()): NotificationsConfirmRelayResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(NotificationsConfirmRelayRequest.serializer(), value).jsonObject, explicitNulls), NotificationsConfirmRelayResponse.serializer()
)

suspend fun HarnessClient.request(value: NotificationsSyncRelayRequest, explicitNulls: Set<String> = emptySet()): NotificationsSyncRelayResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(NotificationsSyncRelayRequest.serializer(), value).jsonObject, explicitNulls), NotificationsSyncRelayResponse.serializer()
)

suspend fun HarnessClient.request(value: AuthRenewRequest, explicitNulls: Set<String> = emptySet()): AuthRenewResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(AuthRenewRequest.serializer(), value).jsonObject, explicitNulls), AuthRenewResponse.serializer()
)

suspend fun HarnessClient.request(value: AuthDevicesListRequest, explicitNulls: Set<String> = emptySet()): AuthDevicesListResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(AuthDevicesListRequest.serializer(), value).jsonObject, explicitNulls), AuthDevicesListResponse.serializer()
)

suspend fun HarnessClient.request(value: AuthDevicesRenameRequest, explicitNulls: Set<String> = emptySet()): AuthDevicesRenameResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(AuthDevicesRenameRequest.serializer(), value).jsonObject, explicitNulls), AuthDevicesRenameResponse.serializer()
)

suspend fun HarnessClient.request(value: AuthDevicesRevokeRequest, explicitNulls: Set<String> = emptySet()): AuthDevicesRevokeResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(AuthDevicesRevokeRequest.serializer(), value).jsonObject, explicitNulls), AuthDevicesRevokeResponse.serializer()
)

suspend fun HarnessClient.request(value: AuthPairingsCreateRequest, explicitNulls: Set<String> = emptySet()): AuthPairingsCreateResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(AuthPairingsCreateRequest.serializer(), value).jsonObject, explicitNulls), AuthPairingsCreateResponse.serializer()
)

suspend fun HarnessClient.request(value: AuthPairingsListRequest, explicitNulls: Set<String> = emptySet()): AuthPairingsListResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(AuthPairingsListRequest.serializer(), value).jsonObject, explicitNulls), AuthPairingsListResponse.serializer()
)

suspend fun HarnessClient.request(value: AuthPairingsCancelRequest, explicitNulls: Set<String> = emptySet()): AuthPairingsCancelResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(AuthPairingsCancelRequest.serializer(), value).jsonObject, explicitNulls), AuthPairingsCancelResponse.serializer()
)

suspend fun HarnessClient.request(value: AuthPairingsApproveRequest, explicitNulls: Set<String> = emptySet()): AuthPairingsApproveResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(AuthPairingsApproveRequest.serializer(), value).jsonObject, explicitNulls), AuthPairingsApproveResponse.serializer()
)

suspend fun HarnessClient.request(value: AuthPairingsDenyRequest, explicitNulls: Set<String> = emptySet()): AuthPairingsDenyResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(AuthPairingsDenyRequest.serializer(), value).jsonObject, explicitNulls), AuthPairingsDenyResponse.serializer()
)

suspend fun HarnessClient.request(value: McpListRequest, explicitNulls: Set<String> = emptySet()): McpListResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(McpListRequest.serializer(), value).jsonObject, explicitNulls), McpListResponse.serializer()
)

suspend fun HarnessClient.request(value: McpAddRequest, explicitNulls: Set<String> = emptySet()): McpAddResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(McpAddRequest.serializer(), value).jsonObject, explicitNulls), McpAddResponse.serializer()
)

suspend fun HarnessClient.request(value: McpTokenSetRequest, explicitNulls: Set<String> = emptySet()): McpTokenSetResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(McpTokenSetRequest.serializer(), value).jsonObject, explicitNulls), McpTokenSetResponse.serializer()
)

suspend fun HarnessClient.request(value: McpRefreshRequest, explicitNulls: Set<String> = emptySet()): McpRefreshResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(McpRefreshRequest.serializer(), value).jsonObject, explicitNulls), McpRefreshResponse.serializer()
)

suspend fun HarnessClient.request(value: McpPolicySetRequest, explicitNulls: Set<String> = emptySet()): McpPolicySetResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(McpPolicySetRequest.serializer(), value).jsonObject, explicitNulls), McpPolicySetResponse.serializer()
)

suspend fun HarnessClient.request(value: McpRemoveRequest, explicitNulls: Set<String> = emptySet()): McpRemoveResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(McpRemoveRequest.serializer(), value).jsonObject, explicitNulls), McpRemoveResponse.serializer()
)

suspend fun HarnessClient.request(value: McpDisconnectRequest, explicitNulls: Set<String> = emptySet()): McpDisconnectResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(McpDisconnectRequest.serializer(), value).jsonObject, explicitNulls), McpDisconnectResponse.serializer()
)

suspend fun HarnessClient.request(value: McpProjectGetRequest, explicitNulls: Set<String> = emptySet()): McpProjectGetResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(McpProjectGetRequest.serializer(), value).jsonObject, explicitNulls), McpProjectGetResponse.serializer()
)

suspend fun HarnessClient.request(value: McpProjectSetRequest, explicitNulls: Set<String> = emptySet()): McpProjectSetResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(McpProjectSetRequest.serializer(), value).jsonObject, explicitNulls), McpProjectSetResponse.serializer()
)

suspend fun HarnessClient.request(value: HelloRequest, explicitNulls: Set<String> = emptySet()): HelloResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(HelloRequest.serializer(), value).jsonObject, explicitNulls), HelloResponse.serializer()
)

suspend fun HarnessClient.request(value: ProjectsListRequest, explicitNulls: Set<String> = emptySet()): ProjectsListResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ProjectsListRequest.serializer(), value).jsonObject, explicitNulls), ProjectsListResponse.serializer()
)

suspend fun HarnessClient.request(value: FilesystemSearchRequest, explicitNulls: Set<String> = emptySet()): FilesystemSearchResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(FilesystemSearchRequest.serializer(), value).jsonObject, explicitNulls), FilesystemSearchResponse.serializer()
)

suspend fun HarnessClient.request(value: FilesystemListRequest, explicitNulls: Set<String> = emptySet()): FilesystemListResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(FilesystemListRequest.serializer(), value).jsonObject, explicitNulls), FilesystemListResponse.serializer()
)

suspend fun HarnessClient.request(value: FilesystemCompleteRequest, explicitNulls: Set<String> = emptySet()): FilesystemCompleteResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(FilesystemCompleteRequest.serializer(), value).jsonObject, explicitNulls), FilesystemCompleteResponse.serializer()
)

suspend fun HarnessClient.request(value: FilesystemCreateRequest, explicitNulls: Set<String> = emptySet()): FilesystemCreateResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(FilesystemCreateRequest.serializer(), value).jsonObject, explicitNulls), FilesystemCreateResponse.serializer()
)

suspend fun HarnessClient.request(value: FilesystemRenameRequest, explicitNulls: Set<String> = emptySet()): FilesystemRenameResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(FilesystemRenameRequest.serializer(), value).jsonObject, explicitNulls), FilesystemRenameResponse.serializer()
)

suspend fun HarnessClient.request(value: FilesystemDeleteRequest, explicitNulls: Set<String> = emptySet()): FilesystemDeleteResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(FilesystemDeleteRequest.serializer(), value).jsonObject, explicitNulls), FilesystemDeleteResponse.serializer()
)

suspend fun HarnessClient.request(value: ProjectsAddRequest, explicitNulls: Set<String> = emptySet()): ProjectsAddResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ProjectsAddRequest.serializer(), value).jsonObject, explicitNulls), ProjectsAddResponse.serializer()
)

suspend fun HarnessClient.request(value: ProjectsConfigureRequest, explicitNulls: Set<String> = emptySet()): ProjectsConfigureResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ProjectsConfigureRequest.serializer(), value).jsonObject, explicitNulls), ProjectsConfigureResponse.serializer()
)

suspend fun HarnessClient.request(value: ModelsListRequest, explicitNulls: Set<String> = emptySet()): ModelsListResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ModelsListRequest.serializer(), value).jsonObject, explicitNulls), ModelsListResponse.serializer()
)

suspend fun HarnessClient.request(value: CredentialsLoginsRequest, explicitNulls: Set<String> = emptySet()): CredentialsLoginsResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(CredentialsLoginsRequest.serializer(), value).jsonObject, explicitNulls), CredentialsLoginsResponse.serializer()
)

suspend fun HarnessClient.request(value: CredentialsLoginStartRequest, explicitNulls: Set<String> = emptySet()): CredentialsLoginStartResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(CredentialsLoginStartRequest.serializer(), value).jsonObject, explicitNulls), CredentialsLoginStartResponse.serializer()
)

suspend fun HarnessClient.request(value: CredentialsLoginAnswerRequest, explicitNulls: Set<String> = emptySet()): CredentialsLoginAnswerResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(CredentialsLoginAnswerRequest.serializer(), value).jsonObject, explicitNulls), CredentialsLoginAnswerResponse.serializer()
)

suspend fun HarnessClient.request(value: CredentialsLoginCancelRequest, explicitNulls: Set<String> = emptySet()): CredentialsLoginCancelResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(CredentialsLoginCancelRequest.serializer(), value).jsonObject, explicitNulls), CredentialsLoginCancelResponse.serializer()
)

suspend fun HarnessClient.request(value: CredentialsListRequest, explicitNulls: Set<String> = emptySet()): CredentialsListResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(CredentialsListRequest.serializer(), value).jsonObject, explicitNulls), CredentialsListResponse.serializer()
)

suspend fun HarnessClient.request(value: CredentialsSetRequest, explicitNulls: Set<String> = emptySet()): CredentialsSetResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(CredentialsSetRequest.serializer(), value).jsonObject, explicitNulls), CredentialsSetResponse.serializer()
)

suspend fun HarnessClient.request(value: CredentialsDeleteRequest, explicitNulls: Set<String> = emptySet()): CredentialsDeleteResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(CredentialsDeleteRequest.serializer(), value).jsonObject, explicitNulls), CredentialsDeleteResponse.serializer()
)

suspend fun HarnessClient.request(value: ConversationWatchRequest, explicitNulls: Set<String> = emptySet()): ConversationWatchResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ConversationWatchRequest.serializer(), value).jsonObject, explicitNulls), ConversationWatchResponse.serializer()
)

suspend fun HarnessClient.request(value: ConversationUnwatchRequest, explicitNulls: Set<String> = emptySet()): ConversationUnwatchResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ConversationUnwatchRequest.serializer(), value).jsonObject, explicitNulls), ConversationUnwatchResponse.serializer()
)

suspend fun HarnessClient.request(value: ConversationPageRequest, explicitNulls: Set<String> = emptySet()): ConversationPageResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ConversationPageRequest.serializer(), value).jsonObject, explicitNulls), ConversationPageResponse.serializer()
)

suspend fun HarnessClient.request(value: ConversationSubmitRequest, explicitNulls: Set<String> = emptySet()): ConversationSubmitResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ConversationSubmitRequest.serializer(), value).jsonObject, explicitNulls), ConversationSubmitResponse.serializer()
)

suspend fun HarnessClient.request(value: ConversationAbortRequest, explicitNulls: Set<String> = emptySet()): ConversationAbortResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ConversationAbortRequest.serializer(), value).jsonObject, explicitNulls), ConversationAbortResponse.serializer()
)

suspend fun HarnessClient.request(value: WorkersListRequest, explicitNulls: Set<String> = emptySet()): WorkersListResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(WorkersListRequest.serializer(), value).jsonObject, explicitNulls), WorkersListResponse.serializer()
)

suspend fun HarnessClient.request(value: WorkersDefaultsSetRequest, explicitNulls: Set<String> = emptySet()): WorkersDefaultsSetResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(WorkersDefaultsSetRequest.serializer(), value).jsonObject, explicitNulls), WorkersDefaultsSetResponse.serializer()
)

suspend fun HarnessClient.request(value: CleanupReviewRequest, explicitNulls: Set<String> = emptySet()): CleanupReviewResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(CleanupReviewRequest.serializer(), value).jsonObject, explicitNulls), CleanupReviewResponse.serializer()
)

suspend fun HarnessClient.request(value: CleanupApplyRequest, explicitNulls: Set<String> = emptySet()): CleanupApplyResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(CleanupApplyRequest.serializer(), value).jsonObject, explicitNulls), CleanupApplyResponse.serializer()
)

suspend fun HarnessClient.request(value: StorageSummaryRequest, explicitNulls: Set<String> = emptySet()): StorageSummaryResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(StorageSummaryRequest.serializer(), value).jsonObject, explicitNulls), StorageSummaryResponse.serializer()
)

suspend fun HarnessClient.request(value: ProjectsStorageRequest, explicitNulls: Set<String> = emptySet()): ProjectsStorageResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ProjectsStorageRequest.serializer(), value).jsonObject, explicitNulls), ProjectsStorageResponse.serializer()
)

suspend fun HarnessClient.request(value: ProjectsStorageCleanRequest, explicitNulls: Set<String> = emptySet()): ProjectsStorageCleanResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ProjectsStorageCleanRequest.serializer(), value).jsonObject, explicitNulls), ProjectsStorageCleanResponse.serializer()
)

suspend fun HarnessClient.request(value: AppsListRequest, explicitNulls: Set<String> = emptySet()): AppsListResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(AppsListRequest.serializer(), value).jsonObject, explicitNulls), AppsListResponse.serializer()
)

suspend fun HarnessClient.request(value: AppsAllowRequest, explicitNulls: Set<String> = emptySet()): AppsAllowResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(AppsAllowRequest.serializer(), value).jsonObject, explicitNulls), AppsAllowResponse.serializer()
)

suspend fun HarnessClient.request(value: AppsPublishDetectedRequest, explicitNulls: Set<String> = emptySet()): AppsPublishDetectedResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(AppsPublishDetectedRequest.serializer(), value).jsonObject, explicitNulls), AppsPublishDetectedResponse.serializer()
)

suspend fun HarnessClient.request(value: AppsIgnoreDetectedRequest, explicitNulls: Set<String> = emptySet()): AppsIgnoreDetectedResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(AppsIgnoreDetectedRequest.serializer(), value).jsonObject, explicitNulls), AppsIgnoreDetectedResponse.serializer()
)

suspend fun HarnessClient.request(value: AppsUnpublishRequest, explicitNulls: Set<String> = emptySet()): AppsUnpublishResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(AppsUnpublishRequest.serializer(), value).jsonObject, explicitNulls), AppsUnpublishResponse.serializer()
)

suspend fun HarnessClient.request(value: AppsLogRequest, explicitNulls: Set<String> = emptySet()): AppsLogResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(AppsLogRequest.serializer(), value).jsonObject, explicitNulls), AppsLogResponse.serializer()
)

suspend fun HarnessClient.request(value: AppsSettingsGetRequest, explicitNulls: Set<String> = emptySet()): AppsSettingsGetResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(AppsSettingsGetRequest.serializer(), value).jsonObject, explicitNulls), AppsSettingsGetResponse.serializer()
)

suspend fun HarnessClient.request(value: AppsSettingsSetRequest, explicitNulls: Set<String> = emptySet()): AppsSettingsSetResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(AppsSettingsSetRequest.serializer(), value).jsonObject, explicitNulls), AppsSettingsSetResponse.serializer()
)

suspend fun HarnessClient.request(value: ArtifactsListRequest, explicitNulls: Set<String> = emptySet()): ArtifactsListResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ArtifactsListRequest.serializer(), value).jsonObject, explicitNulls), ArtifactsListResponse.serializer()
)

suspend fun HarnessClient.request(value: ArtifactsUrlRequest, explicitNulls: Set<String> = emptySet()): ArtifactsUrlResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ArtifactsUrlRequest.serializer(), value).jsonObject, explicitNulls), ArtifactsUrlResponse.serializer()
)

suspend fun HarnessClient.request(value: ArtifactsDeleteRequest, explicitNulls: Set<String> = emptySet()): ArtifactsDeleteResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ArtifactsDeleteRequest.serializer(), value).jsonObject, explicitNulls), ArtifactsDeleteResponse.serializer()
)

suspend fun HarnessClient.request(value: ArtifactsUpdateRequest, explicitNulls: Set<String> = emptySet()): ArtifactsUpdateResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ArtifactsUpdateRequest.serializer(), value).jsonObject, explicitNulls), ArtifactsUpdateResponse.serializer()
)

suspend fun HarnessClient.request(value: ArtifactsLibraryRequest, explicitNulls: Set<String> = emptySet()): ArtifactsLibraryResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ArtifactsLibraryRequest.serializer(), value).jsonObject, explicitNulls), ArtifactsLibraryResponse.serializer()
)

suspend fun HarnessClient.request(value: ArtifactsTrailRequest, explicitNulls: Set<String> = emptySet()): ArtifactsTrailResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ArtifactsTrailRequest.serializer(), value).jsonObject, explicitNulls), ArtifactsTrailResponse.serializer()
)

suspend fun HarnessClient.request(value: ArtifactsChatPagesRequest, explicitNulls: Set<String> = emptySet()): ArtifactsChatPagesResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ArtifactsChatPagesRequest.serializer(), value).jsonObject, explicitNulls), ArtifactsChatPagesResponse.serializer()
)

suspend fun HarnessClient.request(value: ThreadsListRequest, explicitNulls: Set<String> = emptySet()): ThreadsListResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ThreadsListRequest.serializer(), value).jsonObject, explicitNulls), ThreadsListResponse.serializer()
)

suspend fun HarnessClient.request(value: ThreadsMessagesRequest, explicitNulls: Set<String> = emptySet()): ThreadsMessagesResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ThreadsMessagesRequest.serializer(), value).jsonObject, explicitNulls), ThreadsMessagesResponse.serializer()
)

suspend fun HarnessClient.request(value: ThreadsStopRequest, explicitNulls: Set<String> = emptySet()): ThreadsStopResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ThreadsStopRequest.serializer(), value).jsonObject, explicitNulls), ThreadsStopResponse.serializer()
)

suspend fun HarnessClient.request(value: ThreadsAcknowledgeFailureRequest, explicitNulls: Set<String> = emptySet()): ThreadsAcknowledgeFailureResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ThreadsAcknowledgeFailureRequest.serializer(), value).jsonObject, explicitNulls), ThreadsAcknowledgeFailureResponse.serializer()
)

suspend fun HarnessClient.request(value: ThreadsDeleteRequest, explicitNulls: Set<String> = emptySet()): ThreadsDeleteResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ThreadsDeleteRequest.serializer(), value).jsonObject, explicitNulls), ThreadsDeleteResponse.serializer()
)

suspend fun HarnessClient.request(value: ThreadsUndoDeleteRequest, explicitNulls: Set<String> = emptySet()): ThreadsUndoDeleteResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ThreadsUndoDeleteRequest.serializer(), value).jsonObject, explicitNulls), ThreadsUndoDeleteResponse.serializer()
)

suspend fun HarnessClient.request(value: ThreadsDeletePreviewRequest, explicitNulls: Set<String> = emptySet()): ThreadsDeletePreviewResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ThreadsDeletePreviewRequest.serializer(), value).jsonObject, explicitNulls), ThreadsDeletePreviewResponse.serializer()
)

suspend fun HarnessClient.request(value: ThreadsArchiveRequest, explicitNulls: Set<String> = emptySet()): ThreadsArchiveResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ThreadsArchiveRequest.serializer(), value).jsonObject, explicitNulls), ThreadsArchiveResponse.serializer()
)

suspend fun HarnessClient.request(value: ThreadsCreateRequest, explicitNulls: Set<String> = emptySet()): ThreadsCreateResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ThreadsCreateRequest.serializer(), value).jsonObject, explicitNulls), ThreadsCreateResponse.serializer()
)

suspend fun HarnessClient.request(value: ThreadsUpdateRequest, explicitNulls: Set<String> = emptySet()): ThreadsUpdateResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ThreadsUpdateRequest.serializer(), value).jsonObject, explicitNulls), ThreadsUpdateResponse.serializer()
)

suspend fun HarnessClient.request(value: ThreadsHoldRequest, explicitNulls: Set<String> = emptySet()): ThreadsHoldResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ThreadsHoldRequest.serializer(), value).jsonObject, explicitNulls), ThreadsHoldResponse.serializer()
)

suspend fun HarnessClient.request(value: TerminalListRequest, explicitNulls: Set<String> = emptySet()): TerminalListResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(TerminalListRequest.serializer(), value).jsonObject, explicitNulls), TerminalListResponse.serializer()
)

suspend fun HarnessClient.request(value: TerminalOpenRequest, explicitNulls: Set<String> = emptySet()): TerminalOpenResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(TerminalOpenRequest.serializer(), value).jsonObject, explicitNulls), TerminalOpenResponse.serializer()
)

suspend fun HarnessClient.request(value: TerminalResizeRequest, explicitNulls: Set<String> = emptySet()): TerminalResizeResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(TerminalResizeRequest.serializer(), value).jsonObject, explicitNulls), TerminalResizeResponse.serializer()
)

suspend fun HarnessClient.request(value: TerminalCloseRequest, explicitNulls: Set<String> = emptySet()): TerminalCloseResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(TerminalCloseRequest.serializer(), value).jsonObject, explicitNulls), TerminalCloseResponse.serializer()
)

suspend fun HarnessClient.request(value: TerminalKillRequest, explicitNulls: Set<String> = emptySet()): TerminalKillResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(TerminalKillRequest.serializer(), value).jsonObject, explicitNulls), TerminalKillResponse.serializer()
)

suspend fun HarnessClient.request(value: BrowserStatusRequest, explicitNulls: Set<String> = emptySet()): BrowserStatusResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(BrowserStatusRequest.serializer(), value).jsonObject, explicitNulls), BrowserStatusResponse.serializer()
)

suspend fun HarnessClient.request(value: BrowserSettingsSetRequest, explicitNulls: Set<String> = emptySet()): BrowserSettingsSetResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(BrowserSettingsSetRequest.serializer(), value).jsonObject, explicitNulls), BrowserSettingsSetResponse.serializer()
)

suspend fun HarnessClient.request(value: BrowserWatchRequest, explicitNulls: Set<String> = emptySet()): BrowserWatchResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(BrowserWatchRequest.serializer(), value).jsonObject, explicitNulls), BrowserWatchResponse.serializer()
)

suspend fun HarnessClient.request(value: BrowserUnwatchRequest, explicitNulls: Set<String> = emptySet()): BrowserUnwatchResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(BrowserUnwatchRequest.serializer(), value).jsonObject, explicitNulls), BrowserUnwatchResponse.serializer()
)

suspend fun HarnessClient.request(value: BrowserStopRequest, explicitNulls: Set<String> = emptySet()): BrowserStopResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(BrowserStopRequest.serializer(), value).jsonObject, explicitNulls), BrowserStopResponse.serializer()
)

suspend fun HarnessClient.request(value: AdminSettingsGetRequest, explicitNulls: Set<String> = emptySet()): AdminSettingsGetResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(AdminSettingsGetRequest.serializer(), value).jsonObject, explicitNulls), AdminSettingsGetResponse.serializer()
)

suspend fun HarnessClient.request(value: AdminSettingsSetRequest, explicitNulls: Set<String> = emptySet()): AdminSettingsSetResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(AdminSettingsSetRequest.serializer(), value).jsonObject, explicitNulls), AdminSettingsSetResponse.serializer()
)

suspend fun HarnessClient.request(value: AdminRequestsListRequest, explicitNulls: Set<String> = emptySet()): AdminRequestsListResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(AdminRequestsListRequest.serializer(), value).jsonObject, explicitNulls), AdminRequestsListResponse.serializer()
)

suspend fun HarnessClient.request(value: AdminBeginRequest, explicitNulls: Set<String> = emptySet()): AdminBeginResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(AdminBeginRequest.serializer(), value).jsonObject, explicitNulls), AdminBeginResponse.serializer()
)

suspend fun HarnessClient.request(value: AdminSubmitRequest, explicitNulls: Set<String> = emptySet()): AdminSubmitResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(AdminSubmitRequest.serializer(), value).jsonObject, explicitNulls), AdminSubmitResponse.serializer()
)

suspend fun HarnessClient.request(value: AdminStopRequest, explicitNulls: Set<String> = emptySet()): AdminStopResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(AdminStopRequest.serializer(), value).jsonObject, explicitNulls), AdminStopResponse.serializer()
)

suspend fun HarnessClient.request(value: AdminDenyRequest, explicitNulls: Set<String> = emptySet()): AdminDenyResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(AdminDenyRequest.serializer(), value).jsonObject, explicitNulls), AdminDenyResponse.serializer()
)

suspend fun HarnessClient.request(value: BrowserCloseRequest, explicitNulls: Set<String> = emptySet()): BrowserCloseResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(BrowserCloseRequest.serializer(), value).jsonObject, explicitNulls), BrowserCloseResponse.serializer()
)

suspend fun HarnessClient.request(value: BrowserSiteSetRequest, explicitNulls: Set<String> = emptySet()): BrowserSiteSetResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(BrowserSiteSetRequest.serializer(), value).jsonObject, explicitNulls), BrowserSiteSetResponse.serializer()
)

suspend fun HarnessClient.request(value: BrowserNavigateRequest, explicitNulls: Set<String> = emptySet()): BrowserNavigateResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(BrowserNavigateRequest.serializer(), value).jsonObject, explicitNulls), BrowserNavigateResponse.serializer()
)

suspend fun HarnessClient.request(value: BrowserContextRequest, explicitNulls: Set<String> = emptySet()): BrowserContextResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(BrowserContextRequest.serializer(), value).jsonObject, explicitNulls), BrowserContextResponse.serializer()
)

suspend fun HarnessClient.request(value: BrowserLayoutRequest, explicitNulls: Set<String> = emptySet()): BrowserLayoutResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(BrowserLayoutRequest.serializer(), value).jsonObject, explicitNulls), BrowserLayoutResponse.serializer()
)

suspend fun HarnessClient.request(value: BrowserSharpRequest, explicitNulls: Set<String> = emptySet()): BrowserSharpResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(BrowserSharpRequest.serializer(), value).jsonObject, explicitNulls), BrowserSharpResponse.serializer()
)

suspend fun HarnessClient.request(value: BrowserTakeoverRequest, explicitNulls: Set<String> = emptySet()): BrowserTakeoverResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(BrowserTakeoverRequest.serializer(), value).jsonObject, explicitNulls), BrowserTakeoverResponse.serializer()
)

suspend fun HarnessClient.request(value: BrowserHandbackRequest, explicitNulls: Set<String> = emptySet()): BrowserHandbackResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(BrowserHandbackRequest.serializer(), value).jsonObject, explicitNulls), BrowserHandbackResponse.serializer()
)

suspend fun HarnessClient.request(value: BrowserDialogAnswerRequest, explicitNulls: Set<String> = emptySet()): BrowserDialogAnswerResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(BrowserDialogAnswerRequest.serializer(), value).jsonObject, explicitNulls), BrowserDialogAnswerResponse.serializer()
)

suspend fun HarnessClient.request(value: BrowserStandInAnswerRequest, explicitNulls: Set<String> = emptySet()): BrowserStandInAnswerResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(BrowserStandInAnswerRequest.serializer(), value).jsonObject, explicitNulls), BrowserStandInAnswerResponse.serializer()
)

suspend fun HarnessClient.request(value: BrowserAuthAnswerRequest, explicitNulls: Set<String> = emptySet()): BrowserAuthAnswerResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(BrowserAuthAnswerRequest.serializer(), value).jsonObject, explicitNulls), BrowserAuthAnswerResponse.serializer()
)

suspend fun HarnessClient.request(value: BrowserUploadRequest, explicitNulls: Set<String> = emptySet()): BrowserUploadResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(BrowserUploadRequest.serializer(), value).jsonObject, explicitNulls), BrowserUploadResponse.serializer()
)

suspend fun HarnessClient.request(value: BrowserDownloadRequest, explicitNulls: Set<String> = emptySet()): BrowserDownloadResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(BrowserDownloadRequest.serializer(), value).jsonObject, explicitNulls), BrowserDownloadResponse.serializer()
)

suspend fun HarnessClient.request(value: BrowserSignedInRequest, explicitNulls: Set<String> = emptySet()): BrowserSignedInResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(BrowserSignedInRequest.serializer(), value).jsonObject, explicitNulls), BrowserSignedInResponse.serializer()
)

suspend fun HarnessClient.request(value: BrowserSiteClearRequest, explicitNulls: Set<String> = emptySet()): BrowserSiteClearResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(BrowserSiteClearRequest.serializer(), value).jsonObject, explicitNulls), BrowserSiteClearResponse.serializer()
)

suspend fun HarnessClient.request(value: BrowserPopupCloseRequest, explicitNulls: Set<String> = emptySet()): BrowserPopupCloseResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(BrowserPopupCloseRequest.serializer(), value).jsonObject, explicitNulls), BrowserPopupCloseResponse.serializer()
)

suspend fun HarnessClient.request(value: DraftsGetRequest, explicitNulls: Set<String> = emptySet()): DraftsGetResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(DraftsGetRequest.serializer(), value).jsonObject, explicitNulls), DraftsGetResponse.serializer()
)

suspend fun HarnessClient.request(value: DraftsSetRequest, explicitNulls: Set<String> = emptySet()): DraftsSetResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(DraftsSetRequest.serializer(), value).jsonObject, explicitNulls), DraftsSetResponse.serializer()
)

suspend fun HarnessClient.request(value: DraftsAttachmentPutRequest, explicitNulls: Set<String> = emptySet()): DraftsAttachmentPutResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(DraftsAttachmentPutRequest.serializer(), value).jsonObject, explicitNulls), DraftsAttachmentPutResponse.serializer()
)

suspend fun HarnessClient.request(value: DraftsAttachmentGetRequest, explicitNulls: Set<String> = emptySet()): DraftsAttachmentGetResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(DraftsAttachmentGetRequest.serializer(), value).jsonObject, explicitNulls), DraftsAttachmentGetResponse.serializer()
)

suspend fun HarnessClient.request(value: ProjectsDeletePreviewRequest, explicitNulls: Set<String> = emptySet()): ProjectsDeletePreviewResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ProjectsDeletePreviewRequest.serializer(), value).jsonObject, explicitNulls), ProjectsDeletePreviewResponse.serializer()
)

suspend fun HarnessClient.request(value: ProjectsDeleteRequest, explicitNulls: Set<String> = emptySet()): ProjectsDeleteResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ProjectsDeleteRequest.serializer(), value).jsonObject, explicitNulls), ProjectsDeleteResponse.serializer()
)

suspend fun HarnessClient.request(value: ProjectsUndoDeleteRequest, explicitNulls: Set<String> = emptySet()): ProjectsUndoDeleteResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ProjectsUndoDeleteRequest.serializer(), value).jsonObject, explicitNulls), ProjectsUndoDeleteResponse.serializer()
)

suspend fun HarnessClient.request(value: SubscriptionsResetRequest, explicitNulls: Set<String> = emptySet()): SubscriptionsResetResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(SubscriptionsResetRequest.serializer(), value).jsonObject, explicitNulls), SubscriptionsResetResponse.serializer()
)

suspend fun HarnessClient.request(value: UsageTaskRequest, explicitNulls: Set<String> = emptySet()): UsageTaskResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(UsageTaskRequest.serializer(), value).jsonObject, explicitNulls), UsageTaskResponse.serializer()
)

suspend fun HarnessClient.request(value: UsageValueRequest, explicitNulls: Set<String> = emptySet()): UsageValueResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(UsageValueRequest.serializer(), value).jsonObject, explicitNulls), UsageValueResponse.serializer()
)

suspend fun HarnessClient.request(value: SubscriptionsPriceSetRequest, explicitNulls: Set<String> = emptySet()): SubscriptionsPriceSetResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(SubscriptionsPriceSetRequest.serializer(), value).jsonObject, explicitNulls), SubscriptionsPriceSetResponse.serializer()
)

suspend fun HarnessClient.request(value: SubscriptionsUsageRequest, explicitNulls: Set<String> = emptySet()): SubscriptionsUsageResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(SubscriptionsUsageRequest.serializer(), value).jsonObject, explicitNulls), SubscriptionsUsageResponse.serializer()
)

suspend fun HarnessClient.request(value: UsagePauseGetRequest, explicitNulls: Set<String> = emptySet()): UsagePauseGetResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(UsagePauseGetRequest.serializer(), value).jsonObject, explicitNulls), UsagePauseGetResponse.serializer()
)

suspend fun HarnessClient.request(value: UsagePausePauseRequest, explicitNulls: Set<String> = emptySet()): UsagePausePauseResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(UsagePausePauseRequest.serializer(), value).jsonObject, explicitNulls), UsagePausePauseResponse.serializer()
)

suspend fun HarnessClient.request(value: UsagePauseResumeRequest, explicitNulls: Set<String> = emptySet()): UsagePauseResumeResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(UsagePauseResumeRequest.serializer(), value).jsonObject, explicitNulls), UsagePauseResumeResponse.serializer()
)

suspend fun HarnessClient.request(value: UsageDetailRequest, explicitNulls: Set<String> = emptySet()): UsageDetailResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(UsageDetailRequest.serializer(), value).jsonObject, explicitNulls), UsageDetailResponse.serializer()
)

suspend fun HarnessClient.request(value: InspectorRequest, explicitNulls: Set<String> = emptySet()): InspectorResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(InspectorRequest.serializer(), value).jsonObject, explicitNulls), InspectorResponse.serializer()
)

suspend fun HarnessClient.request(value: CacheStatsRequest, explicitNulls: Set<String> = emptySet()): CacheStatsResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(CacheStatsRequest.serializer(), value).jsonObject, explicitNulls), CacheStatsResponse.serializer()
)

suspend fun HarnessClient.request(value: RefsStatusRequest, explicitNulls: Set<String> = emptySet()): RefsStatusResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(RefsStatusRequest.serializer(), value).jsonObject, explicitNulls), RefsStatusResponse.serializer()
)

suspend fun HarnessClient.request(value: PullRequestsListRequest, explicitNulls: Set<String> = emptySet()): PullRequestsListResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(PullRequestsListRequest.serializer(), value).jsonObject, explicitNulls), PullRequestsListResponse.serializer()
)

suspend fun HarnessClient.request(value: PullRequestsLaterRequest, explicitNulls: Set<String> = emptySet()): PullRequestsLaterResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(PullRequestsLaterRequest.serializer(), value).jsonObject, explicitNulls), PullRequestsLaterResponse.serializer()
)

suspend fun HarnessClient.request(value: PullReviewNotesRequest, explicitNulls: Set<String> = emptySet()): PullReviewNotesResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(PullReviewNotesRequest.serializer(), value).jsonObject, explicitNulls), PullReviewNotesResponse.serializer()
)

suspend fun HarnessClient.request(value: PullReviewGetRequest, explicitNulls: Set<String> = emptySet()): PullReviewGetResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(PullReviewGetRequest.serializer(), value).jsonObject, explicitNulls), PullReviewGetResponse.serializer()
)

suspend fun HarnessClient.request(value: PullReviewReadFileRequest, explicitNulls: Set<String> = emptySet()): PullReviewReadFileResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(PullReviewReadFileRequest.serializer(), value).jsonObject, explicitNulls), PullReviewReadFileResponse.serializer()
)

suspend fun HarnessClient.request(value: PullReviewSetViewedRequest, explicitNulls: Set<String> = emptySet()): PullReviewSetViewedResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(PullReviewSetViewedRequest.serializer(), value).jsonObject, explicitNulls), PullReviewSetViewedResponse.serializer()
)

suspend fun HarnessClient.request(value: PullReviewRememberRequest, explicitNulls: Set<String> = emptySet()): PullReviewRememberResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(PullReviewRememberRequest.serializer(), value).jsonObject, explicitNulls), PullReviewRememberResponse.serializer()
)

suspend fun HarnessClient.request(value: PullPostingRequest, explicitNulls: Set<String> = emptySet()): PullPostingResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(PullPostingRequest.serializer(), value).jsonObject, explicitNulls), PullPostingResponse.serializer()
)

suspend fun HarnessClient.request(value: PullDraftGetRequest, explicitNulls: Set<String> = emptySet()): PullDraftGetResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(PullDraftGetRequest.serializer(), value).jsonObject, explicitNulls), PullDraftGetResponse.serializer()
)

suspend fun HarnessClient.request(value: PullDraftSaveRequest, explicitNulls: Set<String> = emptySet()): PullDraftSaveResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(PullDraftSaveRequest.serializer(), value).jsonObject, explicitNulls), PullDraftSaveResponse.serializer()
)

suspend fun HarnessClient.request(value: PullPreviewRequest, explicitNulls: Set<String> = emptySet()): PullPreviewResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(PullPreviewRequest.serializer(), value).jsonObject, explicitNulls), PullPreviewResponse.serializer()
)

suspend fun HarnessClient.request(value: PullSubmitRequest, explicitNulls: Set<String> = emptySet()): PullSubmitResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(PullSubmitRequest.serializer(), value).jsonObject, explicitNulls), PullSubmitResponse.serializer()
)

suspend fun HarnessClient.request(value: PullCancelRequest, explicitNulls: Set<String> = emptySet()): PullCancelResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(PullCancelRequest.serializer(), value).jsonObject, explicitNulls), PullCancelResponse.serializer()
)

suspend fun HarnessClient.request(value: RefsDetailsRequest, explicitNulls: Set<String> = emptySet()): RefsDetailsResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(RefsDetailsRequest.serializer(), value).jsonObject, explicitNulls), RefsDetailsResponse.serializer()
)

suspend fun HarnessClient.request(value: OverviewGetRequest, explicitNulls: Set<String> = emptySet()): OverviewGetResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(OverviewGetRequest.serializer(), value).jsonObject, explicitNulls), OverviewGetResponse.serializer(), expectedType = "overview"
)

suspend fun HarnessClient.request(value: BoardLaterSetRequest, explicitNulls: Set<String> = emptySet()): BoardLaterSetResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(BoardLaterSetRequest.serializer(), value).jsonObject, explicitNulls), BoardLaterSetResponse.serializer()
)

suspend fun HarnessClient.request(value: BoardQuestionClarifyRequest, explicitNulls: Set<String> = emptySet()): BoardQuestionClarifyResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(BoardQuestionClarifyRequest.serializer(), value).jsonObject, explicitNulls), BoardQuestionClarifyResponse.serializer()
)

suspend fun HarnessClient.request(value: BoardGetRequest, explicitNulls: Set<String> = emptySet()): BoardGetResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(BoardGetRequest.serializer(), value).jsonObject, explicitNulls), BoardGetResponse.serializer()
)

suspend fun HarnessClient.request(value: BoardTaskSaveRequest, explicitNulls: Set<String> = emptySet()): BoardTaskSaveResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(BoardTaskSaveRequest.serializer(), value).jsonObject, explicitNulls), BoardTaskSaveResponse.serializer()
)

suspend fun HarnessClient.request(value: BoardTasksReorderRequest, explicitNulls: Set<String> = emptySet()): BoardTasksReorderResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(BoardTasksReorderRequest.serializer(), value).jsonObject, explicitNulls), BoardTasksReorderResponse.serializer()
)

suspend fun HarnessClient.request(value: BoardQuestionAnswerRequest, explicitNulls: Set<String> = emptySet()): BoardQuestionAnswerResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(BoardQuestionAnswerRequest.serializer(), value).jsonObject, explicitNulls), BoardQuestionAnswerResponse.serializer()
)

suspend fun HarnessClient.request(value: BoardLiveMarkWrongRequest, explicitNulls: Set<String> = emptySet()): BoardLiveMarkWrongResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(BoardLiveMarkWrongRequest.serializer(), value).jsonObject, explicitNulls), BoardLiveMarkWrongResponse.serializer()
)

suspend fun HarnessClient.request(value: BoardReportStaleRequest, explicitNulls: Set<String> = emptySet()): BoardReportStaleResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(BoardReportStaleRequest.serializer(), value).jsonObject, explicitNulls), BoardReportStaleResponse.serializer()
)

suspend fun HarnessClient.request(value: BoardTaskHistoryRequest, explicitNulls: Set<String> = emptySet()): BoardTaskHistoryResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(BoardTaskHistoryRequest.serializer(), value).jsonObject, explicitNulls), BoardTaskHistoryResponse.serializer()
)

suspend fun HarnessClient.request(value: BoardTaskTimelineRequest, explicitNulls: Set<String> = emptySet()): BoardTaskTimelineResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(BoardTaskTimelineRequest.serializer(), value).jsonObject, explicitNulls), BoardTaskTimelineResponse.serializer()
)

suspend fun HarnessClient.request(value: BoardFeedbackSetRequest, explicitNulls: Set<String> = emptySet()): BoardFeedbackSetResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(BoardFeedbackSetRequest.serializer(), value).jsonObject, explicitNulls), BoardFeedbackSetResponse.serializer()
)

suspend fun HarnessClient.request(value: CodeSourcesListRequest, explicitNulls: Set<String> = emptySet()): CodeSourcesListResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(CodeSourcesListRequest.serializer(), value).jsonObject, explicitNulls), CodeSourcesListResponse.serializer()
)

suspend fun HarnessClient.request(value: CodeSourcesResolveRequest, explicitNulls: Set<String> = emptySet()): CodeSourcesResolveResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(CodeSourcesResolveRequest.serializer(), value).jsonObject, explicitNulls), CodeSourcesResolveResponse.serializer()
)

suspend fun HarnessClient.request(value: CodeSourcesChangedRequest, explicitNulls: Set<String> = emptySet()): CodeSourcesChangedResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(CodeSourcesChangedRequest.serializer(), value).jsonObject, explicitNulls), CodeSourcesChangedResponse.serializer()
)

suspend fun HarnessClient.request(value: TourReanchorRequest, explicitNulls: Set<String> = emptySet()): TourReanchorResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(TourReanchorRequest.serializer(), value).jsonObject, explicitNulls), TourReanchorResponse.serializer()
)

suspend fun HarnessClient.request(value: FilesListRequest, explicitNulls: Set<String> = emptySet()): FilesListResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(FilesListRequest.serializer(), value).jsonObject, explicitNulls), FilesListResponse.serializer()
)

suspend fun HarnessClient.request(value: FilesFindRequest, explicitNulls: Set<String> = emptySet()): FilesFindResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(FilesFindRequest.serializer(), value).jsonObject, explicitNulls), FilesFindResponse.serializer()
)

suspend fun HarnessClient.request(value: FilesSearchRequest, explicitNulls: Set<String> = emptySet()): FilesSearchResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(FilesSearchRequest.serializer(), value).jsonObject, explicitNulls), FilesSearchResponse.serializer()
)

suspend fun HarnessClient.request(value: FilesReadRequest, explicitNulls: Set<String> = emptySet()): FilesReadResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(FilesReadRequest.serializer(), value).jsonObject, explicitNulls), FilesReadResponse.serializer()
)

suspend fun HarnessClient.request(value: FilesWriteRequest, explicitNulls: Set<String> = emptySet()): FilesWriteResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(FilesWriteRequest.serializer(), value).jsonObject, explicitNulls), FilesWriteResponse.serializer()
)

suspend fun HarnessClient.request(value: ChangesListRequest, explicitNulls: Set<String> = emptySet()): ChangesListResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ChangesListRequest.serializer(), value).jsonObject, explicitNulls), ChangesListResponse.serializer()
)

suspend fun HarnessClient.request(value: ChangesTasksRequest, explicitNulls: Set<String> = emptySet()): ChangesTasksResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ChangesTasksRequest.serializer(), value).jsonObject, explicitNulls), ChangesTasksResponse.serializer()
)

suspend fun HarnessClient.request(value: ChangesFileRequest, explicitNulls: Set<String> = emptySet()): ChangesFileResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ChangesFileRequest.serializer(), value).jsonObject, explicitNulls), ChangesFileResponse.serializer()
)

suspend fun HarnessClient.request(value: CodeReviewGetRequest, explicitNulls: Set<String> = emptySet()): CodeReviewGetResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(CodeReviewGetRequest.serializer(), value).jsonObject, explicitNulls), CodeReviewGetResponse.serializer()
)

suspend fun HarnessClient.request(value: CodeReviewSaveDraftRequest, explicitNulls: Set<String> = emptySet()): CodeReviewSaveDraftResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(CodeReviewSaveDraftRequest.serializer(), value).jsonObject, explicitNulls), CodeReviewSaveDraftResponse.serializer()
)

suspend fun HarnessClient.request(value: CodeReviewSetViewedRequest, explicitNulls: Set<String> = emptySet()): CodeReviewSetViewedResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(CodeReviewSetViewedRequest.serializer(), value).jsonObject, explicitNulls), CodeReviewSetViewedResponse.serializer()
)

suspend fun HarnessClient.request(value: CodeReviewSubmitRequest, explicitNulls: Set<String> = emptySet()): CodeReviewSubmitResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(CodeReviewSubmitRequest.serializer(), value).jsonObject, explicitNulls), CodeReviewSubmitResponse.serializer()
)

suspend fun HarnessClient.request(value: NotificationsConfigRequest, explicitNulls: Set<String> = emptySet()): NotificationsConfigResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(NotificationsConfigRequest.serializer(), value).jsonObject, explicitNulls), NotificationsConfigResponse.serializer()
)

suspend fun HarnessClient.request(value: NotificationsRegisterRequest, explicitNulls: Set<String> = emptySet()): NotificationsRegisterResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(NotificationsRegisterRequest.serializer(), value).jsonObject, explicitNulls), NotificationsRegisterResponse.serializer()
)

suspend fun HarnessClient.request(value: NotificationsRegisterFcmRequest, explicitNulls: Set<String> = emptySet()): NotificationsRegisterFcmResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(NotificationsRegisterFcmRequest.serializer(), value).jsonObject, explicitNulls), NotificationsRegisterFcmResponse.serializer()
)

suspend fun HarnessClient.request(value: NotificationsUnregisterRequest, explicitNulls: Set<String> = emptySet()): NotificationsUnregisterResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(NotificationsUnregisterRequest.serializer(), value).jsonObject, explicitNulls), NotificationsUnregisterResponse.serializer()
)

suspend fun HarnessClient.request(value: NotificationsDeviceRequest, explicitNulls: Set<String> = emptySet()): NotificationsDeviceResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(NotificationsDeviceRequest.serializer(), value).jsonObject, explicitNulls), NotificationsDeviceResponse.serializer()
)

suspend fun HarnessClient.request(value: NotificationsTestRequest, explicitNulls: Set<String> = emptySet()): NotificationsTestResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(NotificationsTestRequest.serializer(), value).jsonObject, explicitNulls), NotificationsTestResponse.serializer()
)

suspend fun HarnessClient.request(value: NotificationsInteractionRequest, explicitNulls: Set<String> = emptySet()): NotificationsInteractionResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(NotificationsInteractionRequest.serializer(), value).jsonObject, explicitNulls), NotificationsInteractionResponse.serializer()
)

suspend fun HarnessClient.request(value: NotificationsPresenceRequest, explicitNulls: Set<String> = emptySet()): NotificationsPresenceResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(NotificationsPresenceRequest.serializer(), value).jsonObject, explicitNulls), NotificationsPresenceResponse.serializer()
)

suspend fun HarnessClient.request(value: NotificationsRecentRequest, explicitNulls: Set<String> = emptySet()): NotificationsRecentResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(NotificationsRecentRequest.serializer(), value).jsonObject, explicitNulls), NotificationsRecentResponse.serializer()
)

suspend fun HarnessClient.request(value: NotificationsShownRequest, explicitNulls: Set<String> = emptySet()): NotificationsShownResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(NotificationsShownRequest.serializer(), value).jsonObject, explicitNulls), NotificationsShownResponse.serializer()
)

suspend fun HarnessClient.request(value: SchedulesListRequest, explicitNulls: Set<String> = emptySet()): SchedulesListResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(SchedulesListRequest.serializer(), value).jsonObject, explicitNulls), SchedulesListResponse.serializer()
)

suspend fun HarnessClient.request(value: SchedulesSaveRequest, explicitNulls: Set<String> = emptySet()): SchedulesSaveResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(SchedulesSaveRequest.serializer(), value).jsonObject, explicitNulls), SchedulesSaveResponse.serializer()
)

suspend fun HarnessClient.request(value: SchedulesDeleteRequest, explicitNulls: Set<String> = emptySet()): SchedulesDeleteResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(SchedulesDeleteRequest.serializer(), value).jsonObject, explicitNulls), SchedulesDeleteResponse.serializer()
)

suspend fun HarnessClient.request(value: SchedulesRunRequest, explicitNulls: Set<String> = emptySet()): SchedulesRunResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(SchedulesRunRequest.serializer(), value).jsonObject, explicitNulls), SchedulesRunResponse.serializer()
)

suspend fun HarnessClient.request(value: ConversationCompactRequest, explicitNulls: Set<String> = emptySet()): ConversationCompactResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ConversationCompactRequest.serializer(), value).jsonObject, explicitNulls), ConversationCompactResponse.serializer()
)

suspend fun HarnessClient.request(value: ConversationWithdrawRequest, explicitNulls: Set<String> = emptySet()): ConversationWithdrawResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ConversationWithdrawRequest.serializer(), value).jsonObject, explicitNulls), ConversationWithdrawResponse.serializer()
)

suspend fun HarnessClient.request(value: ConversationContextRequest, explicitNulls: Set<String> = emptySet()): ConversationContextResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ConversationContextRequest.serializer(), value).jsonObject, explicitNulls), ConversationContextResponse.serializer()
)

suspend fun HarnessClient.request(value: ServerUpdateRequest, explicitNulls: Set<String> = emptySet()): ServerUpdateResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ServerUpdateRequest.serializer(), value).jsonObject, explicitNulls), ServerUpdateResponse.serializer()
)

suspend fun HarnessClient.request(value: ReleaseUpdatesSetRequest, explicitNulls: Set<String> = emptySet()): ReleaseUpdatesSetResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ReleaseUpdatesSetRequest.serializer(), value).jsonObject, explicitNulls), ReleaseUpdatesSetResponse.serializer()
)

suspend fun HarnessClient.request(value: ServerStatusRequest, explicitNulls: Set<String> = emptySet()): ServerStatusResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ServerStatusRequest.serializer(), value).jsonObject, explicitNulls), ServerStatusResponse.serializer()
)

suspend fun HarnessClient.request(value: ServerDrainRequest, explicitNulls: Set<String> = emptySet()): ServerDrainResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(ServerDrainRequest.serializer(), value).jsonObject, explicitNulls), ServerDrainResponse.serializer()
)

suspend fun HarnessClient.request(value: MemoryUndoRequest, explicitNulls: Set<String> = emptySet()): MemoryUndoResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(MemoryUndoRequest.serializer(), value).jsonObject, explicitNulls), MemoryUndoResponse.serializer()
)

suspend fun HarnessClient.request(value: MemoryStatusRequest, explicitNulls: Set<String> = emptySet()): MemoryStatusResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(MemoryStatusRequest.serializer(), value).jsonObject, explicitNulls), MemoryStatusResponse.serializer()
)

suspend fun HarnessClient.request(value: MemoryMaintainRequest, explicitNulls: Set<String> = emptySet()): MemoryMaintainResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(MemoryMaintainRequest.serializer(), value).jsonObject, explicitNulls), MemoryMaintainResponse.serializer()
)

suspend fun HarnessClient.request(value: MemorySettingsSetRequest, explicitNulls: Set<String> = emptySet()): MemorySettingsSetResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(MemorySettingsSetRequest.serializer(), value).jsonObject, explicitNulls), MemorySettingsSetResponse.serializer()
)

suspend fun HarnessClient.request(value: MemoryListRequest, explicitNulls: Set<String> = emptySet()): MemoryListResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(MemoryListRequest.serializer(), value).jsonObject, explicitNulls), MemoryListResponse.serializer()
)

suspend fun HarnessClient.request(value: MemorySectionEditRequest, explicitNulls: Set<String> = emptySet()): MemorySectionEditResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(MemorySectionEditRequest.serializer(), value).jsonObject, explicitNulls), MemorySectionEditResponse.serializer()
)

suspend fun HarnessClient.request(value: MemoryReadRequest, explicitNulls: Set<String> = emptySet()): MemoryReadResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(MemoryReadRequest.serializer(), value).jsonObject, explicitNulls), MemoryReadResponse.serializer()
)

suspend fun HarnessClient.request(value: MemorySearchRequest, explicitNulls: Set<String> = emptySet()): MemorySearchResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(MemorySearchRequest.serializer(), value).jsonObject, explicitNulls), MemorySearchResponse.serializer()
)

suspend fun HarnessClient.request(value: MemoryHistoryRequest, explicitNulls: Set<String> = emptySet()): MemoryHistoryResponse = exchange(
    value.id, withExplicitNulls(wireJson.encodeToJsonElement(MemoryHistoryRequest.serializer(), value).jsonObject, explicitNulls), MemoryHistoryResponse.serializer()
)
