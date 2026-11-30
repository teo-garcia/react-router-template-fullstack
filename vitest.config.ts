import shared from '@teo-garcia/vitest-config-shared'
import { configDefaults, defineConfig, mergeConfig } from 'vitest/config'

const serverTestFiles = ['app/lib/server/**/*.test.ts']

const browserProject = mergeConfig(
  defineConfig(shared),
  defineConfig({
    resolve: {
      tsconfigPaths: true,
    },
    test: {
      name: 'browser',
      setupFiles: ['./vitest.setup.ts'],
      exclude: [...configDefaults.exclude, ...serverTestFiles],
    },
  })
)

const serverProject = defineConfig({
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    name: 'server',
    environment: 'node',
    globals: true,
    include: serverTestFiles,
  },
})

export default defineConfig({
  test: {
    coverage: shared.test?.coverage,
    projects: [browserProject, serverProject],
  },
})
