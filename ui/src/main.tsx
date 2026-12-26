// First: before any module that sets the global (see the file)
import './regenerator-global'
import { App } from './components/app/app'
import { createRootWithProviders } from './create-root-with-providers'

createRootWithProviders(<App />)
