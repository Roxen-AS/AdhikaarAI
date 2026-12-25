export * from "./generated/api";
export {
  type CreateOpenaiConversationBody as CreateOpenaiConversationBodyType,
  type HealthStatus,
  type OpenaiConversation,
  type OpenaiConversationWithMessages,
  type OpenaiError,
  type OpenaiMessage,
  type SendOpenaiMessageBody as SendOpenaiMessageBodyType,
} from "./generated/types";
export * from "./legal-acceptance";
export const MAX_LEGAL_QUESTION_CHARACTERS = 8000;

export * from "./contact-email";
