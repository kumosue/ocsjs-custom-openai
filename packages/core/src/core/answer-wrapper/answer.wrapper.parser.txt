import { AnswererWrapper, OpenAIAnswererConfig } from './interface';
import { createOpenAIAnswererWrapper, DEFAULT_OPENAI_MODEL } from './openai.answerer';

/**
 * 解析题库配置 数据来源可以是 base64 , json , json-string
 */
export class AnswerWrapperParser {
	/** 从 json 字符串中解析 */
	static fromObject(json: any): AnswererWrapper[] {
		const rawList: any[] = json;

		if (rawList && Array.isArray(rawList)) {
			if (rawList.length) {
				const aw: AnswererWrapper[] = [];
				for (let i = 0; i < rawList.length; i++) {
					const item = rawList[i];
					if (!item || typeof item !== 'object') {
						throw new Error(`第 ${i + 1} 个题库配置格式无效`);
					}

					// 原生支持 OpenAI 兼容格式配置对象（支持简写或完整 AnswererWrapper 形态）
					if (item.provider === 'openai' || (item.openai && typeof item.openai === 'object')) {
						const rawOpenai: Partial<OpenAIAnswererConfig> = item.openai || {};
						const apiUrl = String(rawOpenai.apiUrl || item.apiUrl || item.url || '').trim();
						if (!apiUrl) {
							throw new Error(`第 ${i + 1} 个 OpenAI 题库的 接口地址(apiUrl/url) 为空`);
						}
						const model = String(rawOpenai.model || item.model || DEFAULT_OPENAI_MODEL).trim();
						const built = createOpenAIAnswererWrapper({
							...rawOpenai,
							name: item.name || rawOpenai.name,
							apiUrl,
							apiKey: rawOpenai.apiKey ?? item.apiKey ?? '',
							model,
							maxInputChars: rawOpenai.maxInputChars ?? item.maxInputChars,
							maxOutputChars: rawOpenai.maxOutputChars ?? item.maxOutputChars,
							maxTokens: rawOpenai.maxTokens ?? item.maxTokens,
							temperature: rawOpenai.temperature ?? item.temperature,
							systemPrompt: rawOpenai.systemPrompt ?? item.systemPrompt,
							enableVision: rawOpenai.enableVision ?? item.enableVision,
							requestType: item.type || rawOpenai.requestType,
							headers: { ...(item.headers || {}), ...(rawOpenai.headers || {}) }
						});
						if (item.icon) built.icon = item.icon;
						if (item.homepage) built.homepage = item.homepage;
						if (item.gui) built.gui = item.gui;
						aw.push(built);
						continue;
					}

					if (typeof item.name !== 'string') {
						throw new Error(`第 ${i + 1} 个题库的 名字(name) 为空`);
					}
					if (typeof item.url !== 'string') {
						throw new Error(`第 ${i + 1} 个题库的 接口地址(url) 为空`);
					}
					if (typeof item.handler !== 'string') {
						throw new Error(`第 ${i + 1} 个题库的 解析器(handler) 为空`);
					}
					if (item.headers && typeof item.headers !== 'object') {
						throw new Error(`第 ${i + 1} 个题库的 头部信息(header) 应为 对象 格式`);
					}
					if (item.data && typeof item.data !== 'object') {
						throw new Error(`第 ${i + 1} 个题库的 提交数据(data) 应为 对象 格式`);
					}
					const contentTypes = ['json', 'text'] as AnswererWrapper['contentType'][];
					if (item.contentType && contentTypes.every((i) => i !== item.contentType)) {
						throw new Error(`第 ${i + 1} 个题库的 contentType 必须为以下选项中的一个  ${contentTypes.join(', ')}`);
					}
					const methods = ['post', 'get'] as AnswererWrapper['method'][];
					if (item.method && methods.every((i) => i !== item.method)) {
						throw new Error(`第 ${i + 1} 个题库的 method 必须为以下选项中的一个  ${methods.join(', ')}`);
					}
					const types = ['fetch', 'GM_xmlhttpRequest'] as AnswererWrapper['type'][];
					if (item.type && types.every((i) => i !== item.type)) {
						throw new Error(`第 ${i + 1} 个题库的 type 必须为以下选项中的一个  ${types.join(', ')}`);
					}
					aw.push(item as AnswererWrapper);
				}
				return aw;
			} else {
				throw new Error('题库为空！');
			}
		} else {
			throw new Error('题库配置格式错误！');
		}
	}

	static fromJSONString(json: string) {
		const raw = json.toString();
		try {
			return this.fromObject(JSON.parse(raw));
		} catch (e: any) {
			if (e instanceof SyntaxError) {
				throw new Error('格式错误，必须为：json字符串');
			}
			throw e;
		}
	}

	/** 从 base64 解析 */
	static fromBase64(base64: string) {
		return this.fromJSONString(Buffer.from(base64, 'base64').toString('utf8'));
	}

	/**
	 * 解析题库配置 数据来源可以是 base64 , json , json-string
	 */
	static from(value: any): AnswererWrapper[] {
		if (typeof value === 'string') {
			// 安全考虑：已移除远程链接加载题库配置（fromURL），防止「访问一条链接即注入可执行代码」
			if (/^\s*https?:\/\//.test(value)) {
				throw new Error('已不支持从链接加载题库配置，请直接粘贴题库配置内容，或使用「一键获取题库」功能。');
			}
			return this.fromJSONString(value);
		} else {
			return this.fromObject(value);
		}
	}
}
