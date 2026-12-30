import { AnswererScheduleStrategy, AnswererWrapper, SearchInformation, Result } from './interface';
import { executeOpenAIAnswerer } from './openai.answerer';
import { request } from '../utils/request';
import { $ } from '../../utils';

export const AnswerWrapperHandlerConfig = {
	// 超时时间，单位秒
	timeout_seconds: 60,
	// 默认多题库并发调度策略：all=全量并发汇总，race=极速竞速抢答，fallback=按序分级兜底
	strategy: 'all' as AnswererScheduleStrategy
};

/** 判断单个题库返回是否包含至少一个非空有效答案 */
function hasValidAnswer(info: SearchInformation | undefined): boolean {
	if (!info || info.error || !Array.isArray(info.results)) {
		return false;
	}
	return info.results.some((r) => Boolean(r && typeof r.answer === 'string' && r.answer.trim().length > 0));
}

/**
 * 默认题库配置解析器（支持 all / race / fallback 三种并发调度模式）
 *
 * @param answererWrappers 题库配置器数组
 * @param env 上下文解析环境
 * @param options 可选调度参数（覆盖全局 AnswerWrapperHandlerConfig.strategy）
 */
export async function defaultAnswerWrapperHandler(
	answererWrappers: AnswererWrapper[],
	env: {
		title?: string;
		options?: string;
		type?: string;
		images?: string[];
		suggestion_title?: string;
		suggestion_options?: string;
		[x: string]: any;
	},
	options?: {
		strategy?: AnswererScheduleStrategy;
	}
): Promise<SearchInformation[]> {
	const temp: AnswererWrapper[] = JSON.parse(JSON.stringify(answererWrappers));
	if (temp.length === 0) {
		throw new Error('题库配置不能为空，请配置后重新开始自动答题。');
	}

	if (env.title === undefined) env.title = '';
	if (env.options === undefined) env.options = '';
	if (env.type === undefined) env.type = 'unknown';
	if (env.images === undefined) env.images = [];
	if (env.suggestion_title === undefined) env.suggestion_title = '';
	if (env.suggestion_options === undefined) env.suggestion_options = '';

	// 替换占位符
	function resolvePlaceHolder(data: any, phOptions?: { encodeURI?: boolean }) {
		if (typeof data === 'string') {
			const matches = data.match(/\${(.*?)}/g) || [];
			matches.forEach((placeHolder) => {
				const value: any = env[placeHolder.replace(/\${(.*)}/, '$1')];
				data = data.replace(placeHolder, phOptions?.encodeURI ? encodeURIComponent(value) : value);
			});
		} else if (typeof data === 'object' && data !== null) {
			const keys = Object.keys(data);
			for (const key of keys) {
				data[key] = resolvePlaceHolder(data[key], phOptions);
			}
		}
		return data;
	}

	/** 执行单个题库查询 */
	const runSingleWrapper = async (wrapper: AnswererWrapper): Promise<SearchInformation> => {
		if (wrapper.provider === 'openai' || wrapper.openai) {
			return await executeOpenAIAnswerer(wrapper, env, (AnswerWrapperHandlerConfig.timeout_seconds ?? 60) * 1000);
		}

		const {
			name = '未知题库',
			homepage = '#',
			icon,
			method = 'get',
			type = 'fetch',
			contentType = 'json',
			responseType = 'json',
			headers = {},
			data: wrapperData = {},
			handler = 'return (res)=> [JSON.stringify(res), undefined]'
		} = wrapper;

		if (method.toLocaleLowerCase() === 'post') {
			if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
				headers['Content-Type'] = 'application/json';
			}
		}

		try {
			let results: Result[] = [];
			let requestData;
			let url: URL;
			if (method.toLocaleLowerCase() === 'get') {
				url = new URL(resolvePlaceHolder(wrapper.url, { encodeURI: true }));
				Object.keys(wrapperData).forEach((key) => {
					url.searchParams.set(key, resolvePlaceHolder(wrapperData[key]));
				});
				requestData = {};
			} else if (method.toLocaleLowerCase() === 'post') {
				url = new URL(wrapper.url);
				const data: Record<string, string> = Object.create({});
				Object.keys(wrapperData).forEach((key) => {
					if (typeof (wrapperData as any)[key] === 'object' && Reflect.has((wrapperData as any)[key], 'handler')) {
						// eslint-disable-next-line no-new-func
						const fieldHandler = Function(Reflect.get((wrapperData as any)[key], 'handler'))();
						if (typeof fieldHandler !== 'function') {
							throw new Error('data 字段解析器必须返回一个函数');
						}
						const result = fieldHandler(env);
						Reflect.set(data, key, result);
					} else {
						Reflect.set(data, key, resolvePlaceHolder(wrapperData[key]));
					}
				});
				requestData = data;
			} else {
				throw new Error('不支持的请求方式');
			}

			const responseData = await Promise.race([
				request(url.toString(), {
					method,
					responseType: responseType || contentType,
					data: requestData,
					type,
					maxResponseBytes: 1_000_000,
					headers: JSON.parse(JSON.stringify(headers || {}))
				}),
				$.sleep((AnswerWrapperHandlerConfig.timeout_seconds ?? 60) * 1000)
			]);
			if (responseData === undefined) {
				throw new Error('题库请求超时，可能是题库问题，或者请检查网络或者重试。');
			}

			// eslint-disable-next-line no-new-func
			const responseHandler = Function(handler)();
			if (typeof responseHandler !== 'function') {
				throw new Error('handler 响应处理器必须返回一个函数');
			}
			const rawInfo = responseHandler(responseData);
			const info = rawInfo && !Array.isArray(rawInfo) && Array.isArray(rawInfo.list) ? rawInfo.list : rawInfo;
			const extra = rawInfo && !Array.isArray(rawInfo) && Array.isArray(rawInfo.list) ? rawInfo.extra : undefined;
			if (info && Array.isArray(info)) {
				if (info.every((item: any) => Array.isArray(item))) {
					results = results.concat(
						info.map((item: any) => ({
							question: item[0],
							answer: item[1],
							extra_data: item[2] || {}
						}))
					);
				} else {
					results.push({
						question: info[0],
						answer: info[1],
						extra_data: info[2] || {}
					});
				}
			}

			return {
				url: url.toString(),
				name,
				homepage,
				icon,
				results,
				extra,
				response: responseData,
				data: requestData
			};
		} catch (error) {
			console.error(error);
			return {
				url: wrapper.url,
				name,
				homepage,
				icon,
				results: [],
				response: undefined,
				data: undefined,
				error: (error as any)?.message || '题库连接失败'
			};
		}
	};

	const strategy: AnswererScheduleStrategy = options?.strategy || AnswerWrapperHandlerConfig.strategy || 'all';

	// 单题库直接执行，零额外调度开销
	if (temp.length === 1) {
		return [await runSingleWrapper(temp[0])];
	}

	// 顺序分级兜底模式：按题库配置先后依次查询，一旦命中有效答案立即返回，节省后续大模型开销
	if (strategy === 'fallback') {
		const collected: SearchInformation[] = [];
		for (const wrapper of temp) {
			const info = await runSingleWrapper(wrapper);
			collected.push(info);
			if (hasValidAnswer(info)) {
				return collected;
			}
		}
		return collected;
	}

	// 极速竞速抢答模式：全部题库同时并发请求，首个返回有效非空答案的题库立即放行，不等待慢速题库
	if (strategy === 'race') {
		return await new Promise<SearchInformation[]>((resolve) => {
			const settled: Array<SearchInformation | undefined> = new Array(temp.length);
			let finishedCount = 0;
			let resolved = false;

			temp.forEach((wrapper, idx) => {
				runSingleWrapper(wrapper).then((info) => {
					settled[idx] = info;
					finishedCount++;

					if (!resolved && hasValidAnswer(info)) {
						resolved = true;
						// 将最先命中的题库排在首位，同时附带此刻已完成的其余题库信息
						const others = settled.filter((item, i): item is SearchInformation => i !== idx && item !== undefined);
						resolve([info, ...others]);
						return;
					}

					if (!resolved && finishedCount === temp.length) {
						resolved = true;
						resolve(settled.filter((item): item is SearchInformation => item !== undefined));
					}
				});
			});
		});
	}

	// 默认 all 全量并发汇总模式（保持配置先后顺序）
	return await Promise.all(temp.map((wrapper) => runSingleWrapper(wrapper)));
}
