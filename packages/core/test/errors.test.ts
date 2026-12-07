import { describe, expect, it } from 'vitest';
import { MdeskError, isMdeskError, toMdeskError } from '../src/errors.js';
import { err, isErr, isOk, ok, unwrap } from '../src/result.js';

describe('MdeskError', () => {
  it('按错误码映射稳定退出码', () => {
    expect(new MdeskError('MD_ENV_NODE', 'Node 版本过低').exitCode).toBe(3);
    expect(new MdeskError('MD_ACC_EXISTS', '账号已存在').exitCode).toBe(4);
    expect(new MdeskError('MD_LOCK_BUSY', '锁被占用').exitCode).toBe(4);
    expect(new MdeskError('MD_PATH_ESCAPE', '路径逃逸').exitCode).toBe(1);
    expect(new MdeskError('MD_MODEL_ROUTE_INVALID', '路由非法').exitCode).toBe(5);
    expect(new MdeskError('MD_BUDGET_EXCEEDED', '预算超限').exitCode).toBe(3);
    expect(new MdeskError('MD_INTERNAL', '内部错误').exitCode).toBe(6);
    expect(new MdeskError('MD_NOT_IMPLEMENTED', '未实现').exitCode).toBe(6);
    expect(new MdeskError('MD_MATERIAL_SOURCE_DENIED', '源拒绝').exitCode).toBe(1);
    expect(new MdeskError('MD_MATERIALS_DISABLED', '已关闭').exitCode).toBe(1);
    expect(new MdeskError('MD_MATERIAL_RATE_LIMITED', '限速').exitCode).toBe(4);
    expect(new MdeskError('MD_MATERIAL_FETCH_FAILED', '失败').exitCode).toBe(6);
    expect(new MdeskError('MD_MATERIAL_LICENSE_UNKNOWN', '许可证').exitCode).toBe(1);

    expect(new MdeskError('MD_CREDITS_INSUFFICIENT', '积分不足').exitCode).toBe(3);
    expect(new MdeskError('MD_CREDITS_INVALID', '账本非法').exitCode).toBe(1);
    expect(new MdeskError('MD_CREDITS_LOCK_BUSY', '账本锁').exitCode).toBe(4);

    expect(new MdeskError('MD_ASR_CONSENT_REQUIRED', '未同意').exitCode).toBe(1);
    expect(new MdeskError('MD_ASR_BUDGET', '预算').exitCode).toBe(3);
    expect(new MdeskError('MD_ASR_RATE_LIMITED', '限流').exitCode).toBe(4);
    expect(new MdeskError('MD_ASR_FFMPEG', 'FFmpeg').exitCode).toBe(6);
    expect(new MdeskError('MD_ASR_AUTH_FAILED', '鉴权').exitCode).toBe(3);
    expect(new MdeskError('MD_MATERIAL_NOT_FOUND', '不存在').exitCode).toBe(1);
    expect(new MdeskError('MD_MATERIAL_DOWNLOAD_DENIED', '拒绝下载').exitCode).toBe(1);
    expect(new MdeskError('MD_MATERIAL_STORE_INVALID', '存储非法').exitCode).toBe(1);
    expect(new MdeskError('MD_SCRIPT_GENERATION_FAILED', '生成失败').exitCode).toBe(6);
    expect(new MdeskError('MD_SCRIPT_VARIANT_FAILED', '变体失败').exitCode).toBe(6);
    expect(new MdeskError('MD_SCRIPT_VARIANT_NOT_FOUND', '未找到').exitCode).toBe(1);
    expect(new MdeskError('MD_SCRIPT_DEAI_FAILED', '去 AI 失败').exitCode).toBe(1);
    expect(new MdeskError('MD_SCRIPT_ACCOUNT_AMBIGUOUS', '账号歧义').exitCode).toBe(1);
    expect(new MdeskError('MD_SCRIPT_DEDUP_FAILED', '查重失败').exitCode).toBe(1);

    expect(new MdeskError('MD_RADAR_SOURCE_DENIED', '源拒绝').exitCode).toBe(1);
    expect(new MdeskError('MD_RADAR_DISABLED', '关闭').exitCode).toBe(1);
    expect(new MdeskError('MD_RADAR_RATE_LIMITED', '限速').exitCode).toBe(4);
    expect(new MdeskError('MD_RADAR_FETCH_FAILED', '失败').exitCode).toBe(6);
    expect(new MdeskError('MD_RADAR_SOURCE_UNAVAILABLE', '不可用').exitCode).toBe(4);
    expect(new MdeskError('MD_RADAR_STORE_INVALID', '存储').exitCode).toBe(1);
    expect(new MdeskError('MD_RADAR_NOT_FOUND', '不存在').exitCode).toBe(1);
    expect(new MdeskError('MD_RADAR_CONFIG', '配置').exitCode).toBe(3);
    expect(new MdeskError('MD_WECHAT_CREDENTIAL_MISSING', '无凭据').exitCode).toBe(3);
    expect(new MdeskError('MD_PUBLISH_MANUAL_ONLY', '仅人工').exitCode).toBe(1);
    expect(new MdeskError('MD_TASK_NOT_FOUND', '任务不存在').exitCode).toBe(1);
    expect(new MdeskError('MD_TASK_INVALID', '任务非法').exitCode).toBe(1);
    expect(new MdeskError('MD_TASK_INTERRUPTED', '任务中断').exitCode).toBe(6);
  });

  it('保留结构化 details 与 remediation', () => {
    const error = new MdeskError('MD_SCHEMA_INVALID', '数据非法', {
      remediation: '修复字段',
      details: { field: 'mode' },
    });
    expect(error).toMatchObject({
      code: 'MD_SCHEMA_INVALID',
      message: '数据非法',
      remediation: '修复字段',
      details: { field: 'mode' },
      exitCode: 1,
    });
  });

  it('未登记错误码回退 MD_INTERNAL 退出 6', () => {
    expect(new MdeskError('MD_UNKNOWN_CODE', 'x').exitCode).toBe(6);
  });

  it('已知异常原样返回，未知异常收敛为 MD_INTERNAL', () => {
    const known = new MdeskError('MD_ACC_NOT_FOUND', '账号不存在');
    expect(toMdeskError(known)).toBe(known);
    const wrapped = toMdeskError(new TypeError('boom'));
    expect(isMdeskError(wrapped)).toBe(true);
    expect(wrapped.code).toBe('MD_INTERNAL');
    expect(wrapped.exitCode).toBe(6);
    expect((wrapped.cause as Error).message).toBe('boom');
    expect(wrapped.details).toEqual({ name: 'TypeError' });
    expect(JSON.stringify(wrapped.details)).not.toContain('boom');
  });
});

describe('Result', () => {
  it('ok/err 与类型收窄', () => {
    const success = ok(42);
    expect(isOk(success)).toBe(true);
    if (isOk(success)) {
      expect(success.value).toBe(42);
    }
    const failure = err(new MdeskError('MD_SCHEMA_INVALID', 'bad'));
    expect(isErr(failure)).toBe(true);
    expect(() => unwrap(failure)).toThrowError(MdeskError);
  });
});