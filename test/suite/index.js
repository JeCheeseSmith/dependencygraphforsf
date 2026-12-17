const path = require('path');
const Mocha = require('mocha');
const glob = require('glob');

function run() {
	// Create the mocha test
	const mocha = new Mocha({
		ui: 'tdd',
		color: true
	});

	const testsRoot = path.resolve(__dirname, '..');

	// most tests assert direct project class-to-class edges, so they run with method
	// and external class nodes off
	mocha.suite.beforeAll(async () => {
		const vscode = require('vscode');
		await vscode.workspace.getConfiguration('dependencygraphforsf')
			.update('showMethods', false, vscode.ConfigurationTarget.Global);
		await vscode.workspace.getConfiguration('dependencygraphforsf')
			.update('showExternalClasses', false, vscode.ConfigurationTarget.Global);
		await vscode.workspace.getConfiguration('dependencygraphforsf')
			.update('exportSqlite', false, vscode.ConfigurationTarget.Global);
	});
	mocha.suite.afterAll(async () => {
		const vscode = require('vscode');
		await vscode.workspace.getConfiguration('dependencygraphforsf')
			.update('exportSqlite', undefined, vscode.ConfigurationTarget.Global);
		await vscode.workspace.getConfiguration('dependencygraphforsf')
			.update('showMethods', undefined, vscode.ConfigurationTarget.Global);
		await vscode.workspace.getConfiguration('dependencygraphforsf')
			.update('showExternalClasses', undefined, vscode.ConfigurationTarget.Global);
	});

	return new Promise((c, e) => {
		glob('**/**.test.js', { cwd: testsRoot }, (err, files) => {
			if (err) {
				return e(err);
			}

			// Add files to the test suite
			files.forEach(f => mocha.addFile(path.resolve(testsRoot, f)));

			try {
				// Run the mocha test
				mocha.run(failures => {
					if (failures > 0) {
						e(new Error(`${failures} tests failed.`));
					} else {
						c();
					}
				});
			} catch (err) {
				console.error(err);
				e(err);
			}
		});
	});
}

module.exports = {
	run
};
