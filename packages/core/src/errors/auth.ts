export const authErrorMessages = {
  USER_NOT_FOUND: "账号不存在",
  USER_ALREADY_DELETED: "账号已删除",
  CANNOT_MODIFY_SELF: "不能禁用或删除当前登录的管理员账号",
  LAST_ACTIVE_ADMIN_REQUIRED: "至少需要保留一名正常启用的管理员",
  CANNOT_REVOKE_CURRENT_ADMIN_SESSION: "不能强制下线当前管理员",
  USERNAME_CONFIRMATION_MISMATCH: "输入的用户名与目标账号不一致",
  INVALID_AUTH_INPUT: "账号信息格式不正确",
  INVALID_EMAIL_CODE: "邮箱验证码错误或已使用",
  EMAIL_CODE_REQUIRED: "请输入邮箱验证码",
  EMAIL_CODE_EXPIRED: "邮箱验证码已过期",
  EMAIL_CODE_COOLDOWN: "验证码发送过于频繁，请稍后再试",
  TOO_MANY_EMAIL_CODES_TODAY: "该邮箱近 24 小时获取验证码次数已达上限，请稍后再试",
  TOO_MANY_EMAIL_CODE_REQUESTS: "验证码请求过多，请稍后再试",
  EMAIL_ALREADY_IN_USE: "该邮箱已被注册或不可用",
  USERNAME_ALREADY_IN_USE: "该用户名已被使用",
  USER_EMAIL_NOT_BOUND: "当前账号尚未绑定邮箱",
  USER_EMAIL_ALREADY_BOUND: "当前账号已绑定邮箱",
  INVALID_CURRENT_PASSWORD: "原密码错误",
  SAME_PASSWORD: "新密码不能与原密码相同",
  ACCOUNT_DISABLED: "该账号已被管理员禁用，请联系管理员",
  EMAIL_SERVICE_NOT_CONFIGURED: "邮件验证服务未配置，请联系管理员",
  EMAIL_DELIVERY_FAILED: "验证邮件发送失败，请稍后重试",
  FORBIDDEN: "无权访问该资源",
  UNAUTHORIZED: "请先登录后再访问",
  INVALID_CREDENTIALS: "账号或密码错误",
  CAPTCHA_REQUIRED: "请输入图形验证码",
  INVALID_CAPTCHA: "验证码错误，请重新输入",
  CAPTCHA_EXPIRED: "验证码已过期，请刷新后重试",
  TOO_MANY_LOGIN_ATTEMPTS: "登录尝试次数过多，请稍后再试",
  AUTH_FIELDS_REQUIRED: "请输入账号、密码和验证码",
};

export class AuthError extends Error {
  constructor(readonly code: keyof typeof authErrorMessages, readonly status = 400, readonly details?: Record<string, unknown>) {
    super(authErrorMessages[code]);
  }
}
