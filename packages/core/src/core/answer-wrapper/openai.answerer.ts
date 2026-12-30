import { request } from '../utils/request';
import { $ } from '../../utils/common';
import { AnswererWrapper, OpenAIAnswererConfig, SearchExtraFeature, SearchInformation } from './interface';

export const DEFAULT_OPENAI_ANSWERER_NAME = 'OpenAI 智能题库';
export const DEFAULT_OPENAI_API_URL = 'https://api.openai.com/v1';
export const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini';
export const DEFAULT_OPENAI_MAX_INPUT_CHARS = 2000;
export const DEFAULT_OPENAI_MAX_OUTPUT_CHARS = 500;
export const DEFAULT_OPENAI_MAX_RETRIES = 2;

const REASONING_MODEL_REGEX = /(?:reasoner|deepseek-r1|\br1\b|\bqwq\b|\bo1\b|\bo3\b|\bo4\b|thinking)/i;
const RETRYABLE_HTTP_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);

/** 按 Unicode 码点统计真实字数（准确计量中文、符号、Emoji 等） */
export function countUnicodeChars(text: string): number {
	if (!text) return 0;
	return Array.from(text).length;
}

/** 按 Unicode 码点安全截取前 maxChars 个字符 */
export function sliceUnicodeChars(text: string, maxChars: number): string {
	if (!text || maxChars <= 0) return '';
	const chars = Array.from(text);
	if (chars.length <= maxChars) return text;
	return chars.slice(0, maxChars).join('');
}

/** 判断接口地址是否为本地免鉴权服务（localhost / 127.0.0.1 / 局域网本地推理服务） */
export function isLocalOpenAIEndpoint(rawUrl: string): boolean {
	try {
		const parsed = new URL(rawUrl.trim());
		const host = parsed.hostname.toLowerCase();
		return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '0.0.0.0';
	} catch {
		return false;
	}
}

/**
 * 规范化 OpenAI 兼容接口地址为完整的 `/chat/completions` 请求端点
 */
export function normalizeOpenAIChatCompletionsUrl(rawUrl: string): string {
	const trimmed = String(rawUrl || '').trim();
	if (!trimmed) {
		throw new Error('OpenAI 接口地址不能为空');
	}
	let parsed: URL;
	try {
		parsed = new URL(trimmed);
	} catch {
		throw new Error(`OpenAI 接口地址格式无效: ${trimmed}`);
	}
	if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
		throw new Error('OpenAI 接口地址仅支持 http 或 https 协议');
	}

	const cleanPath = parsed.pathname.replace(/\/+$/, '');
	if (/\/chat\/completions$/i.test(cleanPath)) {
		parsed.pathname = cleanPath;
		return parsed.toString();
	}
	if (!cleanPath || cleanPath === '') {
		parsed.pathname = '/v1/chat/completions';
		return parsed.toString();
	}
	parsed.pathname = `${cleanPath}/chat/completions`;
	return parsed.toString();
}

/**
 * 根据 OpenAI 接口地址推导用于连通性探测的 `/models` 地址
 */
export function resolveOpenAIModelsUrl(rawUrl: string): string {
	const chatUrl = normalizeOpenAIChatCompletionsUrl(rawUrl);
	const parsed = new URL(chatUrl);
	parsed.pathname = parsed.pathname.replace(/\/chat\/completions$/i, '/models');
	return parsed.toString();
}

export interface TruncatedQuestionInput {
	title: string;
	options: string;
	truncated: boolean;
	originalChars: number;
	finalChars: number;
}

/**
 * 按用户设置的「最大输入字数」对题目与选项执行智能截断
 */
export function truncateQuestionInput(
	rawTitle: string,
	rawOptions: string,
	maxInputChars?: number
): TruncatedQuestionInput {
	const title = String(rawTitle || '').trim();
	const options = String(rawOptions || '').trim();
	const titleChars = countUnicodeChars(title);
	const optionsChars = countUnicodeChars(options);
	const originalChars = titleChars + optionsChars;
	const limit = typeof maxInputChars === 'number' && Number.isFinite(maxInputChars) ? Math.floor(maxInputChars) : 0;

	if (limit <= 0 || originalChars <= limit) {
		return {
			title,
			options,
			truncated: false,
			originalChars,
			finalChars: originalChars
		};
	}

	if (optionsChars === 0) {
		const finalTitle = sliceUnicodeChars(title, limit);
		return {
			title: finalTitle,
			options: '',
			truncated: true,
			originalChars,
			finalChars: countUnicodeChars(finalTitle)
		};
	}

	let titleBudget: number;
	let optionsBudget: number;
	if (optionsChars <= Math.floor(limit * 0.6)) {
		optionsBudget = optionsChars;
		titleBudget = Math.max(0, limit - optionsBudget);
	} else if (titleChars <= Math.floor(limit * 0.4)) {
		titleBudget = titleChars;
		optionsBudget = Math.max(0, limit - titleBudget);
	} else {
		titleBudget = Math.floor(limit * 0.5);
		optionsBudget = limit - titleBudget;
	}

	const finalTitle = sliceUnicodeChars(title, titleBudget);
	const finalOptions = sliceUnicodeChars(options, optionsBudget);
	return {
		title: finalTitle,
		options: finalOptions,
		truncated: true,
		originalChars,
		finalChars: countUnicodeChars(finalTitle) + countUnicodeChars(finalOptions)
	};
}

export interface TruncatedOutputAnswer {
	answer: string;
	truncated: boolean;
	originalChars: number;
	finalChars: number;
}

/**
 * 按用户设置的「最大输出字数」对 AI 返回答案执行安全字数截断
 */
export function truncateOutputAnswer(rawAnswer: string, maxOutputChars?: number): TruncatedOutputAnswer {
	const cleaned = String(rawAnswer || '').trim();
	const originalChars = countUnicodeChars(cleaned);
	const limit = typeof maxOutputChars === 'number' && Number.isFinite(maxOutputChars) ? Math.floor(maxOutputChars) : 0;

	if (limit <= 0 || originalChars <= limit) {
		return {
			answer: cleaned,
			truncated: false,
			originalChars,
			finalChars: originalChars
		};
	}

	let sliced = sliceUnicodeChars(cleaned, limit).replace(/#+$/g, '').trim();
	if (!sliced && limit > 0) {
		sliced = sliceUnicodeChars(cleaned, limit);
	}
	return {
		answer: sliced,
		truncated: true,
		originalChars,
		finalChars: countUnicodeChars(sliced)
	};
}

/**
 * 计算请求体中的有效 `max_tokens`：
 * 1. 若显式指定了 `maxTokens > 0`，优先采用显式值；
 * 2. 针对常规非推理模型（如 gpt-4o-mini / deepseek-chat / qwen-plus），在客观题（判断/单选/多选）下
 *    自动按选项真实长度收紧生成上限，避免模型长篇输出解释，大幅降低生成耗时；
 * 3. 若设置了 `maxOutputChars > 0`，按中英混合 token 比例折算安全上限。
 */
export function computeEffectiveMaxTokens(
	config: OpenAIAnswererConfig,
	env?: { type?: string; options?: string }
): number | undefined {
	const explicit =
		typeof config.maxTokens === 'number' && Number.isFinite(config.maxTokens) ? Math.floor(config.maxTokens) : 0;
	if (explicit > 0) {
		return explicit;
	}

	const outLimit =
		typeof config.maxOutputChars === 'number' && Number.isFinite(config.maxOutputChars)
			? Math.floor(config.maxOutputChars)
			: 0;
	const baseFromOutputChars = outLimit > 0 ? Math.min(16384, Math.max(64, Math.ceil(outLimit * 2.5) + 64)) : undefined;

	// 推理模型（R1/QwQ/o1/o3 等）思考链会占用 max_tokens，不对其客观题做激进收紧
	const isReasoningModel = REASONING_MODEL_REGEX.test(config.model || '');
	if (!env?.type || isReasoningModel) {
		return baseFromOutputChars;
	}

	if (env.type === 'judgement') {
		return baseFromOutputChars !== undefined ? Math.min(baseFromOutputChars, 64) : 64;
	}

	const optText = String(env.options || '').trim();
	if (env.type === 'single' && optText) {
		const lines = optText.split('\n').map((l) => countUnicodeChars(l.trim()));
		const longestOpt = Math.max(16, ...lines);
		const tightCap = Math.min(2048, Math.max(96, Math.ceil(longestOpt * 2.5) + 48));
		return baseFromOutputChars !== undefined ? Math.min(baseFromOutputChars, tightCap) : tightCap;
	}

	if (env.type === 'multiple' && optText) {
		const totalOptChars = countUnicodeChars(optText);
		const tightCap = Math.min(4096, Math.max(128, Math.ceil(totalOptChars * 2.2) + 64));
		return baseFromOutputChars !== undefined ? Math.min(baseFromOutputChars, tightCap) : tightCap;
	}

	return baseFromOutputChars;
}

function describeQuestionTypeRule(type?: string): { label: string; rule: string } {
	switch (type) {
		case 'single':
			return {
				label: '单选',
				rule: '单选题：仅输出唯一正确选项的完整文本（与原选项字面一致，勿加解释或前缀）。'
			};
		case 'multiple':
			return {
				label: '多选',
				rule: '多选题：仅输出所有正确选项完整文本，项间用 # 连接（如：选项一#选项二），勿换行或解释。'
			};
		case 'judgement':
			return {
				label: '判断',
				rule: '判断题：仅输出“正确”或“错误”二字。'
			};
		case 'completion':
			return {
				label: '填空/简答',
				rule: '填空/简答题：直接输出精炼答案；若有多个空按顺序用 # 分隔（如：空1#空2），勿加“答案：”前缀或分析。'
			};
		default:
			return {
				label: '自动识别',
				rule: '自动判断题型：单选输出唯一正确选项文本；多选用 # 连接各正确选项文本；判断仅输出“正确”或“错误”；填空/简答直接输出精炼答案（多空用 # 分隔），勿输出解释。'
			};
	}
}

/**
 * 构建精简低延迟的 OpenAI Chat Completions 消息列表（降低 Prompt Token 开销与首字延迟 TTFT）
 */
export function buildOpenAIMessages(
	env: {
		title?: string;
		options?: string;
		type?: string;
		images?: string[];
		suggestion_title?: string;
		suggestion_options?: string;
		[x: string]: any;
	},
	config: OpenAIAnswererConfig
): {
	messages: Array<{ role: 'system' | 'user'; content: any }>;
	truncatedInput: TruncatedQuestionInput;
} {
	const useVision = config.enableVision !== false && Array.isArray(env.images) && env.images.length > 0;
	const rawTitle = useVision && env.suggestion_title ? env.suggestion_title : env.title || '';
	const rawOptions = useVision && env.suggestion_options ? env.suggestion_options : env.options || '';

	const truncatedInput = truncateQuestionInput(rawTitle, rawOptions, config.maxInputChars);
	const { label, rule } = describeQuestionTypeRule(env.type);

	const maxOut =
		typeof config.maxOutputChars === 'number' && Number.isFinite(config.maxOutputChars)
			? Math.floor(config.maxOutputChars)
			: 0;

	const systemLines = ['你是极速精准题库解答引擎。只输出最终答案，严禁输出解析、前缀或代码块。', rule];

	if (maxOut > 0) {
		systemLines.push(`【最大字数限制】答案总字数严格控制在 ${maxOut} 字以内。`);
	}
	if (useVision) {
		systemLines.push('图片按顺序对应 [图片1]、[图片2]；若正确选项为图片则直接输出对应 [图片N]。');
	}
	if (config.systemPrompt && config.systemPrompt.trim()) {
		systemLines.push(config.systemPrompt.trim());
	}

	const userLines = [`[${label}] ${truncatedInput.title}`];
	if (truncatedInput.options) {
		userLines.push(`选项:\n${truncatedInput.options}`);
	}
	const userText = userLines.join('\n');

	const userContent: any = useVision
		? [
				{ type: 'text', text: userText },
				...(env.images || []).map((imgUrl) => ({
					type: 'image_url',
					image_url: { url: imgUrl }
				}))
		  ]
		: userText;

	return {
		messages: [
			{ role: 'system', content: systemLines.join('\n') },
			{ role: 'user', content: userContent }
		],
		truncatedInput
	};
}

/**
 * 清理大模型返回文本中的 `<think>...</think>` 思考过程、代码块包裹与冗余前缀
 */
export function cleanModelAnswerText(rawText: string): string {
	let text = String(rawText || '');
	text = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
	if (/<think>/i.test(text)) {
		text = text.replace(/<think>[\s\S]*$/i, '').trim();
	}

	const fenceMatch = text.match(/^```(?:json|text|markdown)?\s*([\s\S]*?)\s*```$/i);
	if (fenceMatch) {
		text = fenceMatch[1].trim();
	}

	if (text.startsWith('{') && text.endsWith('}')) {
		try {
			const parsed = JSON.parse(text);
			if (parsed && typeof parsed === 'object' && 'answer' in parsed) {
				const ans = (parsed as any).answer;
				if (Array.isArray(ans)) {
					text = ans
						.map((item) => String(item).trim())
						.filter(Boolean)
						.join('#');
				} else if (ans !== undefined && ans !== null) {
					text = String(ans).trim();
				}
			}
		} catch {
			// 非严格 JSON 时按纯文本继续处理
		}
	}

	text = text.replace(/^(?:最终答案|正确答案|参考答案|答案|Answer)\s*[:：]\s*/i, '').trim();
	return text;
}

/**
 * 从 OpenAI 兼容响应 JSON 中提取答案文本
 */
export function extractAnswerFromOpenAIResponse(responseData: any): string {
	if (!responseData || typeof responseData !== 'object') {
		throw new Error('OpenAI 接口返回格式无效（非 JSON 对象）');
	}
	if (responseData.error) {
		const msg =
			typeof responseData.error === 'string'
				? responseData.error
				: responseData.error.message || JSON.stringify(responseData.error);
		throw new Error(`OpenAI 接口返回错误: ${msg}`);
	}

	let rawContent = '';
	const choice = Array.isArray(responseData.choices) ? responseData.choices[0] : undefined;
	if (choice) {
		const msgContent = choice.message?.content;
		if (typeof msgContent === 'string') {
			rawContent = msgContent;
		} else if (Array.isArray(msgContent)) {
			rawContent = msgContent.map((part: any) => (typeof part === 'string' ? part : part?.text || '')).join('');
		} else if (typeof choice.text === 'string') {
			rawContent = choice.text;
		}
	} else if (typeof responseData.output_text === 'string') {
		rawContent = responseData.output_text;
	} else if (Array.isArray(responseData.output)) {
		rawContent = responseData.output
			.map((item: any) => (Array.isArray(item?.content) ? item.content.map((c: any) => c?.text || '').join('') : ''))
			.join('');
	}

	return cleanModelAnswerText(rawContent);
}

/**
 * 将 `OpenAIAnswererConfig` 包装为标准的 `AnswererWrapper` 对象
 */
export function createOpenAIAnswererWrapper(config: OpenAIAnswererConfig): AnswererWrapper {
	const normalizedUrl = normalizeOpenAIChatCompletionsUrl(config.apiUrl);
	const parsedOrigin = new URL(normalizedUrl).origin;
	const apiKey = (config.apiKey || '').trim();
	const headers: Record<string, string> = {
		'Content-Type': 'application/json',
		...(config.headers || {})
	};
	if (apiKey) {
		headers.Authorization = /^Bearer\s+/i.test(apiKey) ? apiKey : `Bearer ${apiKey}`;
	}

	return {
		provider: 'openai',
		name: (config.name || '').trim() || DEFAULT_OPENAI_ANSWERER_NAME,
		icon: '🤖',
		url: normalizedUrl,
		homepage: parsedOrigin,
		method: 'post',
		type: config.requestType || 'GM_xmlhttpRequest',
		contentType: 'json',
		responseType: 'json',
		headers,
		data: {},
		handler: 'return (res) => [undefined, res?.choices?.[0]?.message?.content]',
		openai: {
			...config,
			enabled: config.enabled ?? true,
			name: (config.name || '').trim() || DEFAULT_OPENAI_ANSWERER_NAME,
			apiUrl: config.apiUrl.trim(),
			apiKey,
			model: (config.model || '').trim() || DEFAULT_OPENAI_MODEL,
			maxRetries:
				typeof config.maxRetries === 'number' && Number.isFinite(config.maxRetries)
					? Math.max(0, Math.floor(config.maxRetries))
					: DEFAULT_OPENAI_MAX_RETRIES
		}
	};
}

/**
 * 执行单次 OpenAI 兼容协议搜题请求（内置高并发 429/5xx 指数退避重试）
 */
export async function executeOpenAIAnswerer(
	wrapper: AnswererWrapper,
	env: {
		title?: string;
		options?: string;
		type?: string;
		images?: string[];
		suggestion_title?: string;
		suggestion_options?: string;
		[x: string]: any;
	},
	timeoutMs = 60000
): Promise<SearchInformation> {
	const rawConfig = wrapper.openai;
	const name = wrapper.name || rawConfig?.name || DEFAULT_OPENAI_ANSWERER_NAME;
	const homepage = wrapper.homepage || '#';
	const icon = wrapper.icon || '🤖';

	try {
		if (!rawConfig) {
			throw new Error('缺少 OpenAI 题库配置参数 (openai 字段为空)');
		}
		const apiUrl = (rawConfig.apiUrl || wrapper.url || '').trim();
		const endpointUrl = normalizeOpenAIChatCompletionsUrl(apiUrl);
		const model = (rawConfig.model || '').trim();
		if (!model) {
			throw new Error('未填写 OpenAI 模型名称 (model)');
		}

		const apiKey = (rawConfig.apiKey || '').trim();
		if (!apiKey && !isLocalOpenAIEndpoint(endpointUrl) && !wrapper.headers?.Authorization) {
			throw new Error('未配置 OpenAI API Key，请在全局设置或题库配置中填写');
		}

		const { messages, truncatedInput } = buildOpenAIMessages(env, rawConfig);
		const maxTokens = computeEffectiveMaxTokens(rawConfig, {
			type: env.type,
			options: truncatedInput.options
		});
		const temperature =
			typeof rawConfig.temperature === 'number' && Number.isFinite(rawConfig.temperature) ? rawConfig.temperature : 0.1;

		const requestBody: Record<string, any> = {
			model,
			messages,
			temperature,
			stream: false
		};
		if (maxTokens !== undefined) {
			requestBody.max_tokens = maxTokens;
		}

		const headers: Record<string, string> = {
			'Content-Type': 'application/json',
			...(wrapper.headers || {}),
			...(rawConfig.headers || {})
		};
		if (apiKey) {
			headers.Authorization = /^Bearer\s+/i.test(apiKey) ? apiKey : `Bearer ${apiKey}`;
		}

		const maxRetries =
			typeof rawConfig.maxRetries === 'number' && Number.isFinite(rawConfig.maxRetries)
				? Math.max(0, Math.min(5, Math.floor(rawConfig.maxRetries)))
				: DEFAULT_OPENAI_MAX_RETRIES;

		let rawRes: { status: number; responseText: string } | undefined;
		let lastNetworkErr: any;

		for (let attempt = 0; attempt <= maxRetries; attempt++) {
			try {
				rawRes = (await request(endpointUrl, {
					type: wrapper.type || rawConfig.requestType || 'GM_xmlhttpRequest',
					method: 'post',
					responseType: 'text',
					data: requestBody,
					headers,
					anyStatus: true,
					timeout: timeoutMs
				})) as unknown as { status: number; responseText: string };

				if (!RETRYABLE_HTTP_STATUS.has(rawRes.status) || attempt === maxRetries) {
					break;
				}
			} catch (netErr) {
				lastNetworkErr = netErr;
				if (attempt === maxRetries) {
					throw netErr;
				}
			}
			// 指数退避 + 随机抖动，缓解多线程并发瞬间限流 (429 / 503)
			const backoffMs = Math.min(4000, 300 * Math.pow(2, attempt) + Math.floor(Math.random() * 160));
			await $.sleep(backoffMs);
		}

		if (!rawRes) {
			throw lastNetworkErr || new Error('OpenAI 请求未返回响应');
		}

		let parsedJson: any;
		try {
			parsedJson = JSON.parse(rawRes.responseText || '{}');
		} catch {
			if (rawRes.status < 200 || rawRes.status >= 300) {
				const preview = (rawRes.responseText || '').slice(0, 160);
				throw new Error(`HTTP ${rawRes.status}: ${preview || '接口请求失败'}`);
			}
			throw new Error('OpenAI 接口响应不是合法的 JSON 数据');
		}

		if (rawRes.status < 200 || rawRes.status >= 300) {
			const errMsg =
				parsedJson?.error?.message ||
				(typeof parsedJson?.error === 'string' ? parsedJson.error : '') ||
				parsedJson?.msg ||
				parsedJson?.message ||
				`HTTP ${rawRes.status}`;
			throw new Error(`HTTP ${rawRes.status}: ${errMsg}`);
		}

		const extracted = extractAnswerFromOpenAIResponse(parsedJson);
		const truncatedOutput = truncateOutputAnswer(extracted, rawConfig.maxOutputChars);

		const metaParts = [`模型: ${model}`, `答案字数: ${truncatedOutput.finalChars}`];
		if (rawConfig.maxOutputChars && rawConfig.maxOutputChars > 0) {
			metaParts[1] += `/${Math.floor(rawConfig.maxOutputChars)}`;
		}
		if (truncatedInput.truncated) {
			metaParts.push(`输入已截断(${truncatedInput.finalChars}/${truncatedInput.originalChars}字)`);
		}
		if (truncatedOutput.truncated) {
			metaParts.push(`输出已截断(原${truncatedOutput.originalChars}字)`);
		}

		const features: SearchExtraFeature[] = [
			{
				type: 'text',
				text: metaParts.join(' | ').slice(0, 200),
				color: 'gray',
				placement: ['search-result']
			}
		];

		return {
			url: endpointUrl,
			name,
			homepage,
			icon,
			results: truncatedOutput.answer
				? [
						{
							question: env.title || truncatedInput.title,
							answer: truncatedOutput.answer,
							extra_data: {
								model,
								input_chars: truncatedInput.finalChars,
								output_chars: truncatedOutput.finalChars,
								input_truncated: truncatedInput.truncated,
								output_truncated: truncatedOutput.truncated
							}
						}
				  ]
				: [],
			response: parsedJson,
			data: requestBody,
			extra: { features }
		};
	} catch (error) {
		return {
			url: wrapper.url || rawConfig?.apiUrl || '',
			name,
			homepage,
			icon,
			results: [],
			response: undefined,
			data: undefined,
			error: (error as any)?.message || 'OpenAI 题库连接失败'
		};
	}
}
