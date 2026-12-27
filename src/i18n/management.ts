import { MAX_LOG_LIMIT } from '../config/defaults';

const managementErrors = {
  invalidMode: ['无效切换模式', 'Invalid routing mode'],
  expectedBoolean: ['{field} 必须是布尔值', '{field} must be a boolean'],
  invalidTestModel: ['测试模型必须是字符串', 'Test model must be a string'],
  invalidLogLimit: [
    '日志条数须为 1 至 ' + MAX_LOG_LIMIT + ' 之间的整数',
    'Log retention must be a whole number between 1 and ' + MAX_LOG_LIMIT,
  ],
  configSaveFailed: ['配置保存失败，请检查文件权限', 'Could not save the configuration. Check file permissions.'],
  invalidJson: ['请求体不是合法 JSON', 'Request body is not valid JSON'],
  expectedJsonObject: ['请求体必须是 JSON 对象', 'Request body must be a JSON object'],
  missingUpstream: ['上游不存在', 'Upstream does not exist'],
  upstreamDisabled: ['请先启用该中转站', 'Enable this upstream first'],
  unknownApi: ['未知 API', 'Unknown API route'],
  missingUpstreamName: ['请填写中转站名称', 'Enter an upstream name'],
  missingBaseUrl: ['请填写 Base URL', 'Enter a base URL'],
  invalidBaseUrl: ['Base URL 格式错误', 'Invalid base URL'],
  unsafeBaseUrl: [
    'Base URL 须为 HTTP 或 HTTPS 地址，不能包含用户名、密码或片段',
    'Base URL must use HTTP or HTTPS and cannot contain a username, password, or fragment',
  ],
  invalidApiKey: ['API Key 格式错误', 'Invalid API key format'],
  invalidTimeout: [
    '超时时间须为 1 至 2147483647 之间的整数（毫秒）',
    'Timeout must be a whole number between 1 and 2147483647 milliseconds',
  ],
  credentialsRequired: ['请输入用户名和密码', 'Enter your username and password'],
  loginRateLimited: ['登录尝试过多，请稍后再试', 'Too many sign-in attempts. Try again later.'],
  invalidCredentials: ['用户名或密码不正确', 'Incorrect username or password'],
  invalidPasswordChange: [
    '请输入当前密码，新密码至少需要 8 个字符',
    'Enter your current password and a new password of at least 8 characters',
  ],
  invalidCurrentPassword: ['当前密码不正确', 'Incorrect current password'],
  sessionExpired: ['会话已失效，请重新登录', 'Your session has expired. Sign in again.'],
  authenticationRequired: ['请先登录管理界面', 'Sign in to the dashboard first'],
  localAccessOnly: ['仅允许本机同源访问管理界面', 'Dashboard access is restricted to the same local origin'],
  bodyTooLarge: ['请求体过大', 'Request body is too large'],
  requestProcessingFailed: ['网关处理请求失败', 'The gateway could not process the request'],
} as const;

export type ManagementErrorCode = keyof typeof managementErrors;

export function isManagementError(code: unknown): code is ManagementErrorCode {
  return typeof code === 'string' && Object.hasOwn(managementErrors, code);
}

export function formatManagementError(code: ManagementErrorCode, locale: 'zh-CN' | 'en', field?: string) {
  return managementErrors[code][locale === 'en' ? 1 : 0].replace('{field}', () => field ?? '');
}
